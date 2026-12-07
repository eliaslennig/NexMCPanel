package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/jobs"
	"github.com/jackc/pgx/v5"
)

// Server drain/restore around updates.
//
// Before the updater swaps binaries or restarts services, running game
// servers are gracefully stopped (container stop via a server.stop job) so
// worlds save cleanly, then started again afterwards:
//
//   - host updates (auto-updater, manual apply/rollback of nex-api /
//     nex-agent): the drained list is persisted to a small JSON file and
//     restorePendingServers runs at nex-api boot (the API restarts itself
//     mid-update) or inline for components that don't restart it.
//   - remote node agent updates: servers on that node are stopped before
//     the agent.update job is queued and restarted shortly after by a
//     delayed goroutine (jobs wait in the DB queue while the agent
//     restarts via systemd).
//
// Panel-only updates never drain: they don't restart any service.

type pendingServerStart struct {
	ServerID string `json:"server_id"`
	NodeID   string `json:"node_id"`
}

// pendingRestartPath lives next to the releases dir (/opt/nex), writable by
// the service user; falls back to the temp dir when unavailable.
func (d *deps) pendingRestartPath() string {
	name := "pending-server-restart.json"
	if d.cfg.ReleasesDir != "" {
		p := filepath.Join(filepath.Dir(d.cfg.ReleasesDir), name)
		if dir, err := os.Stat(filepath.Dir(p)); err == nil && dir.IsDir() {
			return p
		}
	}
	return filepath.Join(os.TempDir(), name)
}

// runningServers returns servers in a running-ish state. nodeID == ""
// selects the panel host node (enrolled with a loopback fqdn); remote
// panel updates never touch other nodes.
func (d *deps) runningServers(ctx context.Context, nodeID string) []pendingServerStart {
	var rows pgx.Rows
	var err error
	if nodeID == "" {
		rows, err = d.pool.Query(ctx, `
			SELECT s.id::text, s.node_id::text
			FROM servers s JOIN nodes n ON n.id = s.node_id
			WHERE n.fqdn IN ('127.0.0.1','localhost','::1')
			  AND s.status IN ('running','starting')`)
	} else {
		rows, err = d.pool.Query(ctx, `
			SELECT s.id::text, s.node_id::text
			FROM servers s
			WHERE s.node_id=$1 AND s.status IN ('running','starting')`, nodeID)
	}
	if err != nil {
		slog.Warn("update drain: query failed", "err", err)
		return nil
	}
	defer rows.Close()
	var list []pendingServerStart
	for rows.Next() {
		var e pendingServerStart
		if err := rows.Scan(&e.ServerID, &e.NodeID); err == nil {
			list = append(list, e)
		}
	}
	return list
}

// stopServers enqueues graceful stop jobs and waits for them to reach a
// terminal state (up to ~4 minutes; big worlds can take a while to save).
func (d *deps) stopServers(list []pendingServerStart) {
	if len(list) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	for _, e := range list {
		// Optimistic transition like handleLifecycle, then enqueue the stop.
		if _, err := d.pool.Exec(ctx,
			`UPDATE servers SET status='stopping', updated_at=now()
			 WHERE id=$1 AND status IN ('running','starting')`, e.ServerID); err != nil {
			slog.Warn("update drain: status update failed", "server", e.ServerID, "err", err)
		}
		if _, err := d.enqueueServerJob(ctx, jobs.TypeServerStop, e.ServerID, e.NodeID, "", nil); err != nil {
			slog.Warn("update drain: stop job failed", "server", e.ServerID, "err", err)
		}
	}
	slog.Info("update drain: stopping servers", "count", len(list))

	deadline := time.Now().Add(4 * time.Minute)
	for d.countServersActive(ctx, list) > 0 && time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
	if n := d.countServersActive(ctx, list); n > 0 {
		slog.Warn("update drain: servers still stopping, proceeding anyway", "count", n)
	}
}

// startServers enqueues start jobs for drained servers that are still in a
// stopped state. Jobs persist in the DB, so they run as soon as the node
// agent is back online.
func (d *deps) startServers(list []pendingServerStart) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	restored := 0
	for _, e := range list {
		var status string
		if err := d.pool.QueryRow(ctx,
			`SELECT status FROM servers WHERE id=$1`, e.ServerID).Scan(&status); err != nil {
			continue // server deleted meanwhile
		}
		switch status {
		case "stopped", "error", "crashed":
		default:
			continue // already starting/running/stopping
		}
		if _, err := d.pool.Exec(ctx,
			`UPDATE servers SET status='starting', updated_at=now()
			 WHERE id=$1 AND status=$2`, e.ServerID, status); err != nil {
			slog.Warn("update restore: status update failed", "server", e.ServerID, "err", err)
			continue
		}
		if _, err := d.enqueueServerJob(ctx, jobs.TypeServerStart, e.ServerID, e.NodeID, "", nil); err != nil {
			// Roll the optimistic status back so the server isn't stuck.
			_, _ = d.pool.Exec(ctx,
				`UPDATE servers SET status=$2, updated_at=now() WHERE id=$1`, e.ServerID, status)
			slog.Warn("update restore: start job failed", "server", e.ServerID, "err", err)
			continue
		}
		restored++
	}
	if restored > 0 {
		slog.Info("update restore: restarting servers", "count", restored)
	}
}

// countServersActive reports how many of the given servers are not yet in a
// terminal stopped state.
func (d *deps) countServersActive(ctx context.Context, list []pendingServerStart) int {
	if len(list) == 0 {
		return 0
	}
	ids := make([]string, len(list))
	for i, e := range list {
		ids[i] = e.ServerID
	}
	var n int
	err := d.pool.QueryRow(ctx,
		`SELECT count(*) FROM servers
		 WHERE id = ANY($1::uuid[]) AND status NOT IN ('stopped','error','crashed')`,
		ids).Scan(&n)
	if err != nil {
		return 0
	}
	return n
}

// drainServersForUpdate stops every running server on the host node and
// persists them for restorePendingServers. Detached context: a client
// disconnect must not leave servers stopped without a pending record.
func (d *deps) drainServersForUpdate() {
	list := d.runningServers(context.Background(), "")
	if len(list) == 0 {
		return
	}
	d.stopServers(list)
	if data, err := json.Marshal(list); err == nil {
		path := d.pendingRestartPath()
		if err := os.WriteFile(path, data, 0o640); err != nil {
			slog.Warn("update drain: cannot persist pending restarts", "path", path, "err", err)
		}
	}
}

// drainNodeServersForUpdate stops running servers on a specific node before
// its agent self-update. Returns the drained list for later restart.
func (d *deps) drainNodeServersForUpdate(nodeID string) []pendingServerStart {
	list := d.runningServers(context.Background(), nodeID)
	if len(list) == 0 {
		return nil
	}
	d.stopServers(list)
	return list
}

// restorePendingServers starts servers recorded by drainServersForUpdate.
// Safe to call repeatedly: servers that already left the stopped state are
// skipped, and the pending file is removed once processed.
func (d *deps) restorePendingServers() {
	path := d.pendingRestartPath()
	data, err := os.ReadFile(path)
	if err != nil {
		return // nothing pending
	}
	var list []pendingServerStart
	if err := json.Unmarshal(data, &list); err != nil || len(list) == 0 {
		_ = os.Remove(path)
		return
	}
	d.startServers(list)
	_ = os.Remove(path)
}

// schedulePendingRestore is a safety net for the nex-api apply path: the API
// normally dies and the boot hook restores, but if the restart fails the
// pending file would otherwise keep servers down forever.
func (d *deps) schedulePendingRestore(delay time.Duration) {
	go func() {
		time.Sleep(delay)
		d.restorePendingServers()
	}()
}
