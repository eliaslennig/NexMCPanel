// Package jobs implements the persistent, database-backed job queue.
package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Job types dispatched to node agents.
const (
	TypeServerInstall = "server.install"
	TypeServerStart   = "server.start"
	TypeServerStop    = "server.stop"
	TypeServerRestart = "server.restart"
	TypeServerKill    = "server.kill"
	TypeServerDelete  = "server.delete"
	TypeBackupCreate  = "backup.create"
	TypeBackupRestore = "backup.restore"
)

type Job struct {
	ID          string          `json:"id"`
	Type        string          `json:"type"`
	Status      string          `json:"status"`
	Payload     json.RawMessage `json:"payload"`
	Result      json.RawMessage `json:"result,omitempty"`
	Error       string          `json:"error,omitempty"`
	Priority    int             `json:"priority"`
	Attempts    int             `json:"attempts"`
	MaxAttempts int             `json:"max_attempts"`
	Progress    int             `json:"progress"`
	OrgID       string          `json:"org_id,omitempty"`
	ServerID    string          `json:"server_id,omitempty"`
	NodeID      string          `json:"node_id,omitempty"`
	CreatedBy   string          `json:"created_by,omitempty"`
	CreatedAt   time.Time       `json:"created_at"`
	StartedAt   *time.Time      `json:"started_at,omitempty"`
	FinishedAt  *time.Time      `json:"finished_at,omitempty"`
}

// Enqueue inserts a new queued job and returns it.
func Enqueue(ctx context.Context, pool *pgxpool.Pool, j *Job) (*Job, error) {
	if j.Type == "" {
		return nil, errors.New("job type is required")
	}
	if j.MaxAttempts <= 0 {
		j.MaxAttempts = 3
	}
	payload := j.Payload
	if len(payload) == 0 {
		payload = json.RawMessage(`{}`)
	}
	row := pool.QueryRow(ctx,
		`INSERT INTO jobs (type, payload, priority, org_id, server_id, node_id, created_by, max_attempts)
		 VALUES ($1, $2::jsonb, $3, NULLIF($4,'')::uuid, NULLIF($5,'')::uuid, NULLIF($6,'')::uuid, NULLIF($7,'')::uuid, $8)
		 RETURNING id, status, created_at`,
		j.Type, string(payload), j.Priority, j.OrgID, j.ServerID, j.NodeID, j.CreatedBy, j.MaxAttempts)
	out := &Job{Type: j.Type, Payload: payload, Priority: j.Priority,
		OrgID: j.OrgID, ServerID: j.ServerID, NodeID: j.NodeID, CreatedBy: j.CreatedBy,
		MaxAttempts: j.MaxAttempts}
	if err := row.Scan(&out.ID, &out.Status, &out.CreatedAt); err != nil {
		return nil, fmt.Errorf("enqueue job: %w", err)
	}
	return out, nil
}

// Get fetches a job by ID.
func Get(ctx context.Context, pool *pgxpool.Pool, id string) (*Job, error) {
	j := &Job{}
	err := pool.QueryRow(ctx,
		`SELECT id, type, status, payload, COALESCE(result,'null'::jsonb), COALESCE(error,''),
		 priority, attempts, max_attempts, progress,
		 COALESCE(org_id::text,''), COALESCE(server_id::text,''), COALESCE(node_id::text,''),
		 COALESCE(created_by::text,''), created_at, started_at, finished_at
		 FROM jobs WHERE id=$1`, id).
		Scan(&j.ID, &j.Type, &j.Status, &j.Payload, &j.Result, &j.Error,
			&j.Priority, &j.Attempts, &j.MaxAttempts, &j.Progress,
			&j.OrgID, &j.ServerID, &j.NodeID, &j.CreatedBy,
			&j.CreatedAt, &j.StartedAt, &j.FinishedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("job not found")
	}
	return j, err
}

// Claim atomically claims the next runnable queued job for dispatch to a node.
// Only jobs whose node has capacity for dispatch (agent connectivity is checked
// by the caller via the hub) are returned; stale 'claimed'/'running' jobs are
// released back to queued after LockTimeout so crashed dispatchers recover.
func Claim(ctx context.Context, pool *pgxpool.Pool, lockOwner string) (*Job, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	// Requeue jobs stuck in claimed/running beyond the lock timeout.
	_, _ = tx.Exec(ctx,
		`UPDATE jobs SET status='queued', locked_by=NULL, locked_at=NULL
		 WHERE status IN ('claimed','running')
		   AND locked_at < now() - interval '10 minutes'
		   AND attempts < max_attempts`)

	row := tx.QueryRow(ctx,
		`UPDATE jobs SET status='claimed', locked_by=$1, locked_at=now(),
		 attempts=attempts+1, started_at=COALESCE(started_at, now())
		 WHERE id = (
		   SELECT id FROM jobs
		   WHERE status='queued' AND run_at <= now()
		   ORDER BY priority DESC, created_at
		   FOR UPDATE SKIP LOCKED LIMIT 1
		 )
		 RETURNING id, type, payload, priority, attempts, max_attempts,
		   COALESCE(org_id::text,''), COALESCE(server_id::text,''), COALESCE(node_id::text,''),
		   COALESCE(created_by::text,''), created_at`, lockOwner)
	j := &Job{}
	err = row.Scan(&j.ID, &j.Type, &j.Payload, &j.Priority, &j.Attempts, &j.MaxAttempts,
		&j.OrgID, &j.ServerID, &j.NodeID, &j.CreatedBy, &j.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		_ = tx.Commit(ctx)
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return j, nil
}

// Complete marks a job succeeded or failed with an optional error/result.
func Complete(ctx context.Context, pool *pgxpool.Pool, id string, success bool, result json.RawMessage, errMsg string) error {
	status := "succeeded"
	if !success {
		status = "failed"
	}
	var resArg any
	if len(result) > 0 {
		resArg = string(result)
	}
	tag, err := pool.Exec(ctx,
		`UPDATE jobs SET status=$2, result=COALESCE(NULLIF($3,'')::jsonb, result),
		 error=NULLIF($4,''), finished_at=now(), locked_by=NULL, locked_at=NULL,
		 progress = CASE WHEN $2='succeeded' THEN 100 ELSE progress END
		 WHERE id=$1`, id, status, resArg, errMsg)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("job not found")
	}
	return nil
}

// List returns recent jobs with optional filters.
func List(ctx context.Context, pool *pgxpool.Pool, status, serverID string, limit int) ([]Job, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := pool.Query(ctx,
		`SELECT id, type, status, payload, COALESCE(result,'null'::jsonb), COALESCE(error,''),
		 priority, attempts, max_attempts, progress,
		 COALESCE(org_id::text,''), COALESCE(server_id::text,''), COALESCE(node_id::text,''),
		 COALESCE(created_by::text,''), created_at, started_at, finished_at
		 FROM jobs
		 WHERE ($1='' OR status=$1) AND ($2='' OR server_id=$2::uuid)
		 ORDER BY created_at DESC LIMIT $3`,
		status, serverID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Job
	for rows.Next() {
		var j Job
		if err := rows.Scan(&j.ID, &j.Type, &j.Status, &j.Payload, &j.Result, &j.Error,
			&j.Priority, &j.Attempts, &j.MaxAttempts, &j.Progress,
			&j.OrgID, &j.ServerID, &j.NodeID, &j.CreatedBy,
			&j.CreatedAt, &j.StartedAt, &j.FinishedAt); err != nil {
			return nil, err
		}
		out = append(out, j)
	}
	return out, rows.Err()
}
