package api

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/jobs"
)

// Periodic server ops loop: scheduled restarts and plugin auto-updates.
// Runs every 60s; individual checks are cheap indexed queries.

func (d *deps) startServerOpsLoop() {
	go func() {
		time.Sleep(2 * time.Minute) // let the API settle after boot
		ticker := time.NewTicker(60 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			d.checkScheduledRestarts()
			d.checkPluginAutoUpdates()
		}
	}()
	slog.Info("server ops loop enabled")
}

// checkScheduledRestarts finds running servers whose auto-restart interval
// elapsed, warns players in chat, then enqueues a restart job.
func (d *deps) checkScheduledRestarts() {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	rows, err := d.pool.Query(ctx, `
		SELECT id::text, node_id::text, name, auto_restart_warn_min
		FROM servers
		WHERE auto_restart AND status='running'
		  AND last_auto_restart_at IS NOT NULL
		  AND last_auto_restart_at + make_interval(mins => auto_restart_interval_min) <= now()`)
	if err != nil {
		slog.Warn("scheduled restart: query failed", "err", err)
		return
	}
	type due struct {
		id, nodeID, name string
		warnMin          int
	}
	var list []due
	for rows.Next() {
		var x due
		if err := rows.Scan(&x.id, &x.nodeID, &x.name, &x.warnMin); err == nil {
			list = append(list, x)
		}
	}
	rows.Close()

	for _, x := range list {
		// Claim the slot first so overlapping ticks can't double-schedule.
		if _, err := d.pool.Exec(ctx,
			`UPDATE servers SET last_auto_restart_at=now() WHERE id=$1`, x.id); err != nil {
			continue
		}
		go d.runScheduledRestart(x.id, x.nodeID, x.name, x.warnMin)
	}
}

// runScheduledRestart warns in chat for warnMin minutes, then restarts.
// Aborts if the server leaves the running state meanwhile.
func (d *deps) runScheduledRestart(serverID, nodeID, name string, warnMin int) {
	total := warnMin * 60
	for remaining := total; remaining > 0; {
		mins := (remaining + 59) / 60
		if d.hub.IsOnline(nodeID) {
			_ = d.hub.SendStdin(nodeID, serverID,
				fmt.Sprintf("say [NexMCPanel] Server restart in ~%d minute(s)", mins))
		}
		step := remaining
		if step > 60 {
			step = 60
		}
		time.Sleep(time.Duration(step) * time.Second)
		remaining -= step
		// Abort if the server stopped/crashed meanwhile.
		var status string
		if err := d.pool.QueryRow(context.Background(),
			`SELECT status FROM servers WHERE id=$1`, serverID).Scan(&status); err != nil || status != "running" {
			return
		}
	}

	// Optimistic transition + enqueue, mirroring handleLifecycle("restart").
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tag, err := d.pool.Exec(ctx,
		`UPDATE servers SET status='starting', updated_at=now() WHERE id=$1 AND status='running'`, serverID)
	if err != nil || tag.RowsAffected() == 0 {
		return // state changed meanwhile
	}
	if _, err := d.enqueueServerJob(ctx, jobs.TypeServerRestart, serverID, nodeID, "", nil); err != nil {
		_, _ = d.pool.Exec(ctx, `UPDATE servers SET status='running', updated_at=now() WHERE id=$1`, serverID)
		slog.Warn("scheduled restart: enqueue failed", "server", name, "err", err)
		return
	}
	slog.Info("scheduled restart: enqueued", "server", name)
	d.notifyWebhook(serverID, evtScheduledRestart, 0x5b8cff)
}

// checkPluginAutoUpdates runs the daily Modrinth update check for servers
// that opted in, applying compatible updates automatically.
func (d *deps) checkPluginAutoUpdates() {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	rows, err := d.pool.Query(ctx, `
		SELECT id::text FROM servers
		WHERE plugins_auto_update
		  AND (last_plugin_check_at IS NULL
		       OR last_plugin_check_at < now() - interval '24 hours')`)
	if err != nil {
		return
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, id := range ids {
		// Claim the check slot up-front; a failed run retries tomorrow.
		_, _ = d.pool.Exec(ctx,
			`UPDATE servers SET last_plugin_check_at=now() WHERE id=$1`, id)
		go d.autoUpdateServerPlugins(id)
	}
}

// autoUpdateServerPlugins checks tracked plugins against Modrinth and
// installs newer compatible versions.
func (d *deps) autoUpdateServerPlugins(serverID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	updated, err := d.checkPluginUpdates(ctx, serverID)
	if err != nil || len(updated) == 0 {
		return
	}
	for _, u := range updated {
		if err := d.applyPluginUpdate(ctx, serverID, u.Filename, u.LatestVersionID); err != nil {
			slog.Warn("plugin auto-update failed", "server", serverID, "file", u.Filename, "err", err)
			continue
		}
		slog.Info("plugin auto-updated", "server", serverID, "file", u.Filename,
			"to", u.LatestVersionNumber)
	}
	if len(updated) > 0 {
		d.notifyWebhook(serverID, fmt.Sprintf("%s (%d)", evtPluginAutoUpdate, len(updated)), 0xa371f7)
	}
}
