// Package scheduler runs the control-plane job dispatcher: it claims queued
// jobs from Postgres and pushes them to connected node agents, and reaps
// stale state (dead agents' running jobs, offline nodes).
package scheduler

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/eliaslennig/NexMCPanel/internal/jobs"
	"github.com/eliaslennig/NexMCPanel/internal/nodes"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// jobPayload mirrors the payload written by the API when enqueueing.
type jobPayload struct {
	Server   *agentprotocol.ServerSpec `json:"server"`
	Params   map[string]string         `json:"params"`
	BackupID string                    `json:"backup_id"`
}

// Run starts the dispatcher loop until ctx is cancelled.
func Run(ctx context.Context, pool *pgxpool.Pool, hub *nodes.Hub) {
	s := &Scheduler{pool: pool, hub: hub, owner: "scheduler-" + time.Now().Format("150405")}
	s.loop(ctx)
}

type Scheduler struct {
	pool  *pgxpool.Pool
	hub   *nodes.Hub
	owner string
}

func (s *Scheduler) loop(ctx context.Context) {
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	reaper := time.NewTicker(30 * time.Second)
	defer reaper.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			s.dispatchOnce(ctx)
		case <-reaper.C:
			s.reap(ctx)
		}
	}
}

// dispatchOnce claims up to N queued jobs and sends them to their node agent.
func (s *Scheduler) dispatchOnce(ctx context.Context) {
	for i := 0; i < 10; i++ {
		j, err := jobs.Claim(ctx, s.pool, s.owner)
		if err != nil {
			slog.Error("job claim failed", "err", err)
			return
		}
		if j == nil {
			return
		}
		s.dispatch(ctx, j)
	}
}

func (s *Scheduler) dispatch(ctx context.Context, j *jobs.Job) {
	// Jobs without a node can't be dispatched; fail them.
	if j.NodeID == "" {
		_ = jobs.Complete(ctx, s.pool, j.ID, false, nil, "job has no target node")
		return
	}
	if !s.hub.IsOnline(j.NodeID) {
		// Node offline: release the claim back to queued for later retry.
		_, _ = s.pool.Exec(ctx,
			`UPDATE jobs SET status='queued', locked_by=NULL, locked_at=NULL, attempts=GREATEST(attempts-1,0)
			 WHERE id=$1`, j.ID)
		return
	}

	var payload jobPayload
	if err := json.Unmarshal(j.Payload, &payload); err != nil {
		_ = jobs.Complete(ctx, s.pool, j.ID, false, nil, "invalid job payload: "+err.Error())
		return
	}
	// Node-level jobs (agent self-update) carry no server spec.
	if payload.Server == nil && j.Type != jobs.TypeAgentUpdate {
		_ = jobs.Complete(ctx, s.pool, j.ID, false, nil, "job payload missing server spec")
		return
	}

	backupID := payload.BackupID
	if backupID == "" && payload.Params != nil {
		backupID = payload.Params["backup_id"]
	}
	agentJob := &agentprotocol.Job{
		ID: j.ID, Type: j.Type, ServerID: j.ServerID, Attempt: j.Attempts,
		Server: payload.Server, Params: payload.Params, BackupID: backupID,
	}
	if err := s.hub.SendJob(j.NodeID, agentJob); err != nil {
		_, _ = s.pool.Exec(ctx,
			`UPDATE jobs SET status='queued', locked_by=NULL, locked_at=NULL WHERE id=$1`, j.ID)
		return
	}
	// Mark running; agent result will complete it.
	_, _ = s.pool.Exec(ctx,
		`UPDATE jobs SET status='running', locked_at=now() WHERE id=$1`, j.ID)
}

// reap performs periodic maintenance:
//   - nodes that haven't been seen recently are marked offline (the hub also
//     marks them on disconnect; this covers crashed API/agent pairs).
//   - jobs stuck 'running' beyond the lock timeout are failed by Claim's
//     requeue path; additionally, jobs whose attempts are exhausted are failed.
func (s *Scheduler) reap(ctx context.Context) {
	// Mark queued jobs on offline nodes — leave them queued; agents will pick
	// them up on reconnect. Nothing destructive here.
	_, _ = s.pool.Exec(ctx,
		`UPDATE jobs SET status='failed', error='max attempts exceeded', finished_at=now()
		 WHERE status='queued' AND attempts >= max_attempts`)
	_, _ = s.pool.Exec(ctx,
		`UPDATE jobs SET status='failed', error='agent did not report result', finished_at=now()
		 WHERE status='running' AND locked_at < now() - interval '15 minutes'`)
}
