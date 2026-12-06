package api

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/nodes"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// Lifecycle webhooks: posts Discord-compatible {"content": ...} payloads to
// each server's configured webhook_url on status transitions. Admins set
// the URL in server settings; any endpoint accepting that JSON shape works
// (Discord, Slack via webhook relay, ntfy, etc.).

var webhookHTTP = &http.Client{Timeout: 8 * time.Second}

// notifyEvents maps agent-reported statuses to human-readable event text.
// Transient states (starting/stopping/installing) are skipped.
var notifyEvents = map[string]string{
	"running": "🟢 server started",
	"stopped": "⚪ server stopped",
	"crashed": "🔴 server crashed",
	"error":   "⛔ server error",
}

// installStatusHook wires agent status reports into webhook delivery.
// Called once from NewRouter.
func (d *deps) installStatusHook() {
	nodes.StatusHandler = func(st *agentprotocol.ServerStatusChange) {
		if msg, ok := notifyEvents[st.Status]; ok {
			d.notifyWebhook(st.ServerID, msg)
			if st.Status == "running" {
				// Re-arm the auto-restart schedule from the actual start,
				// but only on the transition into running (the hub calls
				// this before it writes the new status).
				_, _ = d.pool.Exec(context.Background(),
					`UPDATE servers SET last_auto_restart_at=now()
					 WHERE id=$1 AND status <> 'running'`, st.ServerID)
			}
		}
	}
}

// notifyWebhook looks up the server's webhook URL and posts the event.
// Runs async; failures are logged, never fatal.
func (d *deps) notifyWebhook(serverID, event string) {
	var name, url string
	err := d.pool.QueryRow(context.Background(),
		`SELECT name, webhook_url FROM servers WHERE id=$1`, serverID).Scan(&name, &url)
	if err != nil || url == "" {
		return
	}
	go func() {
		body, _ := json.Marshal(map[string]string{
			"content": "**" + name + "** — " + event,
		})
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := webhookHTTP.Do(req)
		if err != nil {
			slog.Debug("webhook post failed", "server", name, "err", err)
			return
		}
		resp.Body.Close()
		if resp.StatusCode >= 300 {
			slog.Debug("webhook post rejected", "server", name, "status", resp.StatusCode)
		}
	}()
}
