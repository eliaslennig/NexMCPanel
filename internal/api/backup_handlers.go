package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/audit"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/internal/jobs"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

type backupView struct {
	ID          string     `json:"id"`
	ServerID    string     `json:"server_id"`
	Name        string     `json:"name"`
	Status      string     `json:"status"`
	SizeBytes   *int64     `json:"size_bytes,omitempty"`
	Checksum    string     `json:"checksum,omitempty"`
	StorageRef  string     `json:"storage_ref,omitempty"`
	Error       string     `json:"error,omitempty"`
	CreatedAt   time.Time  `json:"created_at"`
	CompletedAt *time.Time `json:"completed_at,omitempty"`
}

const backupColumns = `id, server_id, name, status, size_bytes, COALESCE(checksum,''),
	COALESCE(storage_ref,''), COALESCE(error,''), created_at, completed_at`

func scanBackup(row interface{ Scan(...any) error }) (*backupView, error) {
	b := &backupView{}
	err := row.Scan(&b.ID, &b.ServerID, &b.Name, &b.Status, &b.SizeBytes,
		&b.Checksum, &b.StorageRef, &b.Error, &b.CreatedAt, &b.CompletedAt)
	return b, err
}

// handleListBackups lists backups for a server.
func (d *deps) handleListBackups(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "view")
	if !ok {
		return
	}
	rows, err := d.pool.Query(r.Context(),
		`SELECT `+backupColumns+` FROM backups WHERE server_id=$1 AND status<>'deleted'
		 ORDER BY created_at DESC LIMIT 200`, s.ID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to list backups")
		return
	}
	defer rows.Close()
	out := []backupView{}
	for rows.Next() {
		b, err := scanBackup(rows)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "scan error")
			return
		}
		out = append(out, *b)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

// handleCreateBackup enqueues a backup job.
func (d *deps) handleCreateBackup(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "backups")
	if !ok {
		return
	}
	var req struct {
		Name      string `json:"name"`
		WorldOnly bool   `json:"world_only"`
	}
	_ = DecodeJSON(r, &req)
	if req.Name == "" {
		req.Name = "backup-" + time.Now().UTC().Format("20060102-150405")
		if req.WorldOnly {
			req.Name += "-world"
		}
	}
	if len(req.Name) > 128 {
		WriteError(w, http.StatusBadRequest, "name too long")
		return
	}
	params := map[string]string{"backup_id": ""}
	var backupID string
	err := d.pool.QueryRow(r.Context(),
		`INSERT INTO backups (server_id, name, status, created_by)
		 VALUES ($1,$2,'creating',$3) RETURNING id`,
		s.ID, req.Name, auth.FromContext(r.Context()).UserID).Scan(&backupID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to create backup record")
		return
	}
	params["backup_id"] = backupID
	if req.WorldOnly {
		params["world_only"] = "1"
	}
	job, err := d.enqueueServerJob(r.Context(), jobs.TypeBackupCreate, s.ID, s.NodeID,
		auth.FromContext(r.Context()).UserID, params)
	if err != nil {
		_, _ = d.pool.Exec(r.Context(), `UPDATE backups SET status='failed', error='enqueue failed' WHERE id=$1`, backupID)
		WriteError(w, http.StatusInternalServerError, "failed to enqueue backup job")
		return
	}
	audit.Record(r.Context(), d.pool, r, auth.FromContext(r.Context()).UserID,
		"backup.create", "backup", backupID, map[string]any{"server": s.ID, "job": job.ID})
	WriteJSON(w, http.StatusAccepted, map[string]any{"data": map[string]any{"id": backupID, "job_id": job.ID}})
}

// backupByID loads a backup and verifies the caller holds the given
// permission on its parent server.
func (d *deps) backupByID(w http.ResponseWriter, r *http.Request, perm string) (*backupView, *serverView, bool) {
	id := PathID(r, "backupId")
	if !ValidUUID(id) {
		WriteError(w, http.StatusBadRequest, "invalid backup id")
		return nil, nil, false
	}
	row := d.pool.QueryRow(r.Context(),
		`SELECT `+backupColumns+` FROM backups WHERE id=$1 AND status<>'deleted'`, id)
	b, err := scanBackup(row)
	if err != nil {
		WriteError(w, http.StatusNotFound, "backup not found")
		return nil, nil, false
	}
	s, err := d.loadServer(r.Context(), b.ServerID)
	if err != nil || s == nil {
		WriteError(w, http.StatusNotFound, "server not found")
		return nil, nil, false
	}
	p := auth.FromContext(r.Context())
	if !hasPerm(serverPerms(r.Context(), d.pool, s, p), perm) {
		WriteError(w, http.StatusForbidden, "not authorized")
		return nil, nil, false
	}
	return b, s, true
}

// handleRestoreBackup enqueues a restore job; requires the server stopped.
func (d *deps) handleRestoreBackup(w http.ResponseWriter, r *http.Request) {
	b, s, ok := d.backupByID(w, r, "backups")
	if !ok {
		return
	}
	if b.Status != "ready" {
		WriteError(w, http.StatusConflict, "backup is not ready (status: "+b.Status+")")
		return
	}
	if s.Status != "stopped" && s.Status != "error" {
		WriteError(w, http.StatusConflict, "server must be stopped before restoring")
		return
	}
	if b.StorageRef == "" {
		WriteError(w, http.StatusConflict, "backup has no stored archive")
		return
	}
	_, err := d.pool.Exec(r.Context(), `UPDATE backups SET status='restoring' WHERE id=$1`, b.ID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to mark backup restoring")
		return
	}
	job, err := d.enqueueServerJobWithBackup(r.Context(), jobs.TypeBackupRestore, s, b,
		auth.FromContext(r.Context()).UserID)
	if err != nil {
		_, _ = d.pool.Exec(r.Context(), `UPDATE backups SET status='ready' WHERE id=$1`, b.ID)
		WriteError(w, http.StatusInternalServerError, "failed to enqueue restore job")
		return
	}
	audit.Record(r.Context(), d.pool, r, auth.FromContext(r.Context()).UserID,
		"backup.restore", "backup", b.ID, map[string]any{"server": s.ID, "job": job.ID})
	WriteJSON(w, http.StatusAccepted, map[string]any{"data": map[string]any{"job_id": job.ID}})
}

// handleDownloadBackup streams a ready backup archive from its node to the
// client in chunks (backups can far exceed the single-read size cap).
func (d *deps) handleDownloadBackup(w http.ResponseWriter, r *http.Request) {
	b, s, ok := d.backupByID(w, r, "backups")
	if !ok {
		return
	}
	if b.Status != "ready" || b.StorageRef == "" {
		WriteError(w, http.StatusConflict, "backup is not downloadable (status: "+b.Status+")")
		return
	}
	if s.NodeID == "" || !d.hub.IsOnline(s.NodeID) {
		WriteError(w, http.StatusConflict, "node agent is not connected")
		return
	}
	dir, base := filepath.Split(strings.TrimSuffix(b.StorageRef, "/"))
	dir = strings.TrimSuffix(dir, "/")
	if dir == "" || base == "" || strings.Contains(base, "/") {
		WriteError(w, http.StatusConflict, "backup storage reference is invalid")
		return
	}

	fsReq := func(op string, offset, size int64) (*agentprotocol.FSResult, error) {
		return d.hub.FSRequest(r.Context(), s.NodeID, &agentprotocol.FSRequest{
			ID: fmt.Sprintf("fs-%d", time.Now().UnixNano()), ServerID: s.ID,
			Op: op, Path: base, Dir: dir, Offset: offset, Size: size,
		}, 60*time.Second)
	}

	st, err := fsReq("stat", 0, 0)
	if err != nil || !st.OK {
		msg := "file operation failed"
		if err != nil {
			msg = err.Error()
		} else if st.Error != "" {
			msg = st.Error
		}
		WriteError(w, http.StatusBadGateway, msg)
		return
	}
	total := st.Size

	name := b.Name
	if name == "" {
		name = "backup"
	}
	var sb strings.Builder
	for _, c := range name {
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '_' || c == '-' {
			sb.WriteRune(c)
		} else {
			sb.WriteByte('-')
		}
	}
	fname := sb.String() + ".tar.gz"

	w.Header().Set("Content-Type", "application/gzip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", fname))
	w.Header().Set("Content-Length", strconv.FormatInt(total, 10))
	w.WriteHeader(http.StatusOK)

	const chunk = 4 << 20 // 4 MiB per agent round-trip
	for offset := int64(0); offset < total; {
		res, err := fsReq("read", offset, chunk)
		if err != nil {
			return // client sees truncated stream; headers already sent
		}
		if !res.OK {
			return
		}
		data, err := base64.StdEncoding.DecodeString(res.Content)
		if err != nil || len(data) == 0 {
			return
		}
		if _, err := w.Write(data); err != nil {
			return
		}
		offset += int64(len(data))
	}
}

// enqueueServerJobWithBackup enqueues a job whose agent params include the
// backup archive path.
func (d *deps) enqueueServerJobWithBackup(ctx context.Context, jobType string, s *serverView, b *backupView, userID string) (*jobs.Job, error) {
	spec, err := d.buildServerSpec(ctx, s)
	if err != nil {
		return nil, err
	}
	payload, _ := json.Marshal(map[string]any{
		"server":    spec,
		"backup_id": b.ID,
		"params":    map[string]string{"archive": b.StorageRef},
	})
	return jobs.Enqueue(ctx, d.pool, &jobs.Job{
		Type: jobType, Payload: payload, ServerID: s.ID,
		NodeID: s.NodeID, CreatedBy: userID,
	})
}

// handleDeleteBackup marks a backup deleted (org admin+).
func (d *deps) handleDeleteBackup(w http.ResponseWriter, r *http.Request) {
	b, s, ok := d.backupByID(w, r, "backups")
	if !ok {
		return
	}
	if b.Status == "restoring" || b.Status == "creating" {
		WriteError(w, http.StatusConflict, "cannot delete a backup while it is "+b.Status)
		return
	}
	_, err := d.pool.Exec(r.Context(),
		`UPDATE backups SET status='deleted', deleted_at=now() WHERE id=$1`, b.ID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to delete backup")
		return
	}
	audit.Record(r.Context(), d.pool, r, auth.FromContext(r.Context()).UserID,
		"backup.delete", "backup", b.ID, map[string]any{"server": s.ID})
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// applyJobResult is invoked by the hub for every agent job result; it keeps
// job rows, backup rows, and deleted servers consistent.
func (d *deps) applyJobResult(res *agentprotocol.JobResult) {
	ctx := context.Background()
	// Load job to find linked server/backup.
	j, err := jobs.Get(ctx, d.pool, res.JobID)
	if err != nil {
		return
	}
	var resultJSON []byte
	if len(res.Data) > 0 {
		resultJSON = res.Data
	}
	_ = jobs.Complete(ctx, d.pool, res.JobID, res.Success, resultJSON, res.Error)

	if j.ServerID == "" {
		return
	}

	switch j.Type {
	case jobs.TypeBackupCreate:
		var data struct {
			SizeBytes  int64  `json:"size_bytes"`
			Checksum   string `json:"checksum"`
			StorageRef string `json:"storage_ref"`
		}
		if res.Success {
			_ = json.Unmarshal(res.Data, &data)
			_, _ = d.pool.Exec(ctx,
				`UPDATE backups SET status='ready', size_bytes=$2, checksum=$3, storage_ref=$4, completed_at=now()
				 WHERE id = (SELECT id FROM backups WHERE server_id=$1 AND status='creating' ORDER BY created_at DESC LIMIT 1)`,
				j.ServerID, data.SizeBytes, data.Checksum, data.StorageRef)
		} else {
			_, _ = d.pool.Exec(ctx,
				`UPDATE backups SET status='failed', error=$2, completed_at=now()
				 WHERE id = (SELECT id FROM backups WHERE server_id=$1 AND status='creating' ORDER BY created_at DESC LIMIT 1)`,
				j.ServerID, res.Error)
		}
	case jobs.TypeBackupRestore:
		status := "ready"
		if !res.Success {
			status = "ready" // restore failure returns backup to ready
		}
		_, _ = d.pool.Exec(ctx,
			`UPDATE backups SET status=$2 WHERE server_id=$1 AND status='restoring'`,
			j.ServerID, status)
	case jobs.TypeServerDelete:
		if res.Success {
			_, _ = d.pool.Exec(ctx, `DELETE FROM servers WHERE id=$1`, j.ServerID)
			_, _ = d.pool.Exec(ctx, `DELETE FROM backups WHERE server_id=$1`, j.ServerID)
		} else {
			_, _ = d.pool.Exec(ctx, `UPDATE servers SET status='stopped', updated_at=now() WHERE id=$1`, j.ServerID)
		}
	default:
		// Lifecycle jobs: agent status messages drive server.status; nothing
		// extra needed here beyond job bookkeeping.
	}
}
