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

// Lifecycle webhooks: posts Discord-compatible embed payloads to each
// server's configured webhook_url on status transitions and automation
// events. Any endpoint accepting Discord's {"embeds": [...]} shape works.

var webhookHTTP = &http.Client{Timeout: 8 * time.Second}

// notifyEvents maps agent-reported statuses to embed title + color.
// Transient states (starting/stopping/installing) are skipped.
var notifyEvents = map[string]struct {
	title string
	color int
}{
	"running": {"Server started", 0x3fb950},
	"stopped": {"Server stopped", 0x8b95a9},
	"crashed": {"Server crashed", 0xef5b52},
	"error":   {"Server error", 0xd29922},
}

// Automation events reuse the same embed shape with custom titles/colors.
const (
	evtScheduledRestart = "Scheduled restart"
	evtPluginAutoUpdate = "Plugins auto-updated"
)

// installStatusHook wires agent status reports into webhook delivery.
// Called once from NewRouter.
func (d *deps) installStatusHook() {
	nodes.StatusHandler = func(st *agentprotocol.ServerStatusChange) {
		if ev, ok := notifyEvents[st.Status]; ok {
			d.notifyWebhook(st.ServerID, ev.title, ev.color)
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

// notifyWebhook looks up the server and posts a rich embed.
// Runs async; failures are logged, never fatal.
func (d *deps) notifyWebhook(serverID, title string, color int) {
	var name, game, version string
	err := d.pool.QueryRow(context.Background(),
		`SELECT name, game, version FROM servers WHERE id=$1`, serverID).Scan(&name, &game, &version)
	if err != nil {
		return
	}
	go func() {
		embed := map[string]any{
			"title":       title,
			"description": "**" + name + "**",
			"color":       color,
			"fields": []map[string]any{
				{"name": "Server", "value": name, "inline": true},
				{"name": "Game", "value": game + " " + version, "inline": true},
			},
			"footer":    map[string]string{"text": "NexMCPanel"},
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		}
		body, _ := json.Marshal(map[string]any{"embeds": []any{embed}})
		var url string
		if err := d.pool.QueryRow(context.Background(),
			`SELECT webhook_url FROM servers WHERE id=$1`, serverID).Scan(&url); err != nil || url == "" {
			return
		}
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
