package api

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nex-sh/nex/internal/audit"
	"github.com/nex-sh/nex/internal/auth"
	"github.com/nex-sh/nex/internal/jobs"
)

// handleListJobs returns recent jobs, optionally filtered by server/status.
func (d *deps) handleListJobs(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	status := r.URL.Query().Get("status")
	serverID, _ := QueryUUID(r, "server_id")
	limit := 50
	out, err := jobs.List(r.Context(), d.pool, status, serverID, limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to list jobs")
		return
	}
	// Non-admins only see jobs in their orgs.
	if !p.IsAdmin {
		filtered := out[:0]
		for _, j := range out {
			if j.OrgID == "" {
				continue
			}
			role, err := orgRoleFor(r, d.pool, j.OrgID, p.UserID)
			if err == nil && role != "" {
				filtered = append(filtered, j)
			}
		}
		out = filtered
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func orgRoleFor(r *http.Request, pool *pgxpool.Pool, orgID, userID string) (string, error) {
	var role string
	err := pool.QueryRow(r.Context(),
		`SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2`, orgID, userID).Scan(&role)
	return role, err
}

// handleGetJob returns a single job.
func (d *deps) handleGetJob(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	id := PathID(r, "id")
	j, err := jobs.Get(r.Context(), d.pool, id)
	if err != nil {
		WriteError(w, http.StatusNotFound, "job not found")
		return
	}
	if !p.IsAdmin && j.OrgID != "" {
		role, _ := orgRoleFor(r, d.pool, j.OrgID, p.UserID)
		if role == "" {
			WriteError(w, http.StatusForbidden, "not authorized")
			return
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": j})
}

// handleListTemplates returns install templates (readable by any user).
func (d *deps) handleListTemplates(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	rows, err := d.pool.Query(r.Context(),
		`SELECT id, game, name, version, image, startup, default_port, udp_ports, memory_mb, cpu_percent, disk_mb, created_at
		 FROM templates ORDER BY game, version`)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to list templates")
		return
	}
	defer rows.Close()
	type tpl struct {
		ID          string    `json:"id"`
		Game        string    `json:"game"`
		Name        string    `json:"name"`
		Version     string    `json:"version"`
		Image       string    `json:"image"`
		Startup     string    `json:"startup"`
		DefaultPort int       `json:"default_port"`
		UDPPorts    []int32   `json:"udp_ports"`
		MemoryMB    int       `json:"memory_mb"`
		CPUPercent  int       `json:"cpu_percent"`
		DiskMB      int       `json:"disk_mb"`
		CreatedAt   time.Time `json:"created_at"`
	}
	out := []tpl{}
	for rows.Next() {
		var t tpl
		if err := rows.Scan(&t.ID, &t.Game, &t.Name, &t.Version, &t.Image, &t.Startup,
			&t.DefaultPort, &t.UDPPorts, &t.MemoryMB, &t.CPUPercent, &t.DiskMB, &t.CreatedAt); err != nil {
			WriteError(w, http.StatusInternalServerError, "scan error")
			return
		}
		out = append(out, t)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

// handleListAudit returns audit events (org admins see their org; platform
// admins see everything).
func (d *deps) handleListAudit(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	orgFilter, _ := QueryUUID(r, "org_id")
	limit := 100
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 500 {
			limit = n
		}
	}
	var rows interface {
		Next() bool
		Scan(...any) error
		Err() error
		Close()
	}
	var err error
	if p.IsAdmin {
		rows, err = d.pool.Query(r.Context(),
			`SELECT id, COALESCE(org_id::text,''), COALESCE(user_id::text,''), action,
			 resource_type, COALESCE(resource_id,''), COALESCE(ip_address,''), created_at
			 FROM audit_events
			 WHERE ($1='' OR org_id=$1::uuid)
			 ORDER BY created_at DESC LIMIT $2`, orgFilter, limit)
	} else {
		rows, err = d.pool.Query(r.Context(),
			`SELECT e.id, COALESCE(e.org_id::text,''), COALESCE(e.user_id::text,''), e.action,
			 e.resource_type, COALESCE(e.resource_id,''), COALESCE(e.ip_address,''), e.created_at
			 FROM audit_events e
			 WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.org_id=e.org_id AND m.user_id=$1)
			   AND ($2='' OR e.org_id=$2::uuid)
			 ORDER BY e.created_at DESC LIMIT $3`, p.UserID, orgFilter, limit)
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to list audit events")
		return
	}
	defer rows.Close()
	type ev struct {
		ID           string    `json:"id"`
		OrgID        string    `json:"org_id,omitempty"`
		UserID       string    `json:"user_id,omitempty"`
		Action       string    `json:"action"`
		ResourceType string    `json:"resource_type,omitempty"`
		ResourceID   string    `json:"resource_id,omitempty"`
		IPAddress    string    `json:"ip_address,omitempty"`
		CreatedAt    time.Time `json:"created_at"`
	}
	out := []ev{}
	for rows.Next() {
		var e ev
		var rt *string
		if err := rows.Scan(&e.ID, &e.OrgID, &e.UserID, &e.Action, &rt, &e.ResourceID, &e.IPAddress, &e.CreatedAt); err != nil {
			WriteError(w, http.StatusInternalServerError, "scan error")
			return
		}
		if rt != nil {
			e.ResourceType = *rt
		}
		out = append(out, e)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

// ---- API tokens ------------------------------------------------------------

// handleListTokens lists the caller's API tokens (hashes never exposed).
func (d *deps) handleListTokens(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	rows, err := d.pool.Query(r.Context(),
		`SELECT id, name, scopes, created_at, expires_at, last_used_at, revoked_at
		 FROM api_tokens WHERE user_id=$1 ORDER BY created_at DESC`, p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to list tokens")
		return
	}
	defer rows.Close()
	type tok struct {
		ID         string     `json:"id"`
		Name       string     `json:"name"`
		Scopes     []string   `json:"scopes"`
		CreatedAt  time.Time  `json:"created_at"`
		ExpiresAt  *time.Time `json:"expires_at,omitempty"`
		LastUsedAt *time.Time `json:"last_used_at,omitempty"`
		RevokedAt  *time.Time `json:"revoked_at,omitempty"`
	}
	out := []tok{}
	for rows.Next() {
		var t tok
		if err := rows.Scan(&t.ID, &t.Name, &t.Scopes, &t.CreatedAt, &t.ExpiresAt, &t.LastUsedAt, &t.RevokedAt); err != nil {
			WriteError(w, http.StatusInternalServerError, "scan error")
			return
		}
		out = append(out, t)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

// handleCreateToken issues a new API token; the raw value is shown once.
func (d *deps) handleCreateToken(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var req struct {
		Name      string   `json:"name"`
		Scopes    []string `json:"scopes"`
		ExpiresIn string   `json:"expires_in"` // e.g. "30d", "365d", "" = never
	}
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		WriteError(w, http.StatusBadRequest, "name is required")
		return
	}
	// Validate scopes against a small allowlist.
	allowed := map[string]bool{
		"servers:read": true, "servers:write": true, "files:read": true, "files:write": true,
		"backups:read": true, "backups:write": true, "nodes:read": true, "jobs:read": true,
		"*": true,
	}
	for _, s := range req.Scopes {
		if !allowed[s] {
			WriteError(w, http.StatusBadRequest, "unknown scope: "+s)
			return
		}
	}
	raw, err := auth.NewToken()
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to generate token")
		return
	}
	var expiresAt *time.Time
	if req.ExpiresIn != "" {
		days := parseDays(req.ExpiresIn)
		if days <= 0 {
			WriteError(w, http.StatusBadRequest, "invalid expires_in (use e.g. 30d)")
			return
		}
		t := time.Now().Add(time.Duration(days) * 24 * time.Hour)
		expiresAt = &t
	}
	var id string
	err = d.pool.QueryRow(r.Context(),
		`INSERT INTO api_tokens (user_id, name, token_hash, scopes, expires_at)
		 VALUES ($1,$2,$3,$4,$5) RETURNING id`,
		p.UserID, strings.TrimSpace(req.Name), auth.TokenHash(raw), req.Scopes, expiresAt).Scan(&id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to create token")
		return
	}
	audit.Record(r.Context(), d.pool, r, "", p.UserID, "token.create", "api_token", id,
		map[string]any{"name": req.Name})
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{
		"id": id, "token": raw, // shown once
	}})
}

func parseDays(s string) int {
	s = strings.TrimSuffix(strings.TrimSpace(s), "d")
	var n int
	for _, c := range s {
		if c < '0' || c > '9' {
			return -1
		}
		n = n*10 + int(c-'0')
	}
	return n
}

// handleRevokeToken revokes an API token.
func (d *deps) handleRevokeToken(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	id := PathID(r, "id")
	tag, err := d.pool.Exec(r.Context(),
		`UPDATE api_tokens SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`,
		id, p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to revoke token")
		return
	}
	if tag.RowsAffected() == 0 {
		WriteError(w, http.StatusNotFound, "token not found or already revoked")
		return
	}
	audit.Record(r.Context(), d.pool, r, "", p.UserID, "token.revoke", "api_token", id, nil)
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// ---- dashboard -------------------------------------------------------------

// handleDashboard returns aggregate stats for the overview page.
func (d *deps) handleDashboard(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ctx := r.Context()

	type counts struct {
		Total      int `json:"total"`
		Running    int `json:"running"`
		Stopped    int `json:"stopped"`
		Installing int `json:"installing"`
		Unhealthy  int `json:"unhealthy"`
	}
	var c counts
	if p.IsAdmin {
		_ = d.pool.QueryRow(ctx,
			`SELECT count(*),
			 count(*) FILTER (WHERE status='running'),
			 count(*) FILTER (WHERE status='stopped'),
			 count(*) FILTER (WHERE status='installing'),
			 count(*) FILTER (WHERE status IN ('crashed','error'))
			 FROM servers`).Scan(&c.Total, &c.Running, &c.Stopped, &c.Installing, &c.Unhealthy)
	} else {
		_ = d.pool.QueryRow(ctx,
			`SELECT count(*),
			 count(*) FILTER (WHERE s.status='running'),
			 count(*) FILTER (WHERE s.status='stopped'),
			 count(*) FILTER (WHERE s.status='installing'),
			 count(*) FILTER (WHERE s.status IN ('crashed','error'))
			 FROM servers s
			 WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.org_id=s.org_id AND m.user_id=$1)`,
			p.UserID).Scan(&c.Total, &c.Running, &c.Stopped, &c.Installing, &c.Unhealthy)
	}

	type nodeStat struct {
		Total   int `json:"total"`
		Online  int `json:"online"`
		Offline int `json:"offline"`
	}
	var ns nodeStat
	if p.IsAdmin {
		_ = d.pool.QueryRow(ctx,
			`SELECT count(*),
			 count(*) FILTER (WHERE status='online'),
			 count(*) FILTER (WHERE status<>'online')
			 FROM nodes`).Scan(&ns.Total, &ns.Online, &ns.Offline)
	} else {
		_ = d.pool.QueryRow(ctx,
			`SELECT count(*),
			 count(*) FILTER (WHERE n.status='online'),
			 count(*) FILTER (WHERE n.status<>'online')
			 FROM nodes n
			 WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.org_id=n.org_id AND m.user_id=$1)`,
			p.UserID).Scan(&ns.Total, &ns.Online, &ns.Offline)
	}

	// Recent jobs (last 10).
	recentJobs, _ := jobs.List(ctx, d.pool, "", "", 10)
	if !p.IsAdmin {
		filtered := recentJobs[:0]
		for _, j := range recentJobs {
			if j.OrgID == "" {
				continue
			}
			role, _ := orgRoleFor(r, d.pool, j.OrgID, p.UserID)
			if role != "" {
				filtered = append(filtered, j)
			}
		}
		recentJobs = filtered
	}

	// Recent audit events (last 15).
	type ev struct {
		Action     string    `json:"action"`
		ResourceID string    `json:"resource_id,omitempty"`
		CreatedAt  time.Time `json:"created_at"`
	}
	events := []ev{}
	rows, err := d.pool.Query(ctx,
		`SELECT action, COALESCE(resource_id,''), created_at FROM audit_events
		 WHERE ($1::boolean OR user_id = $2::uuid)
		 ORDER BY created_at DESC LIMIT 15`,
		p.IsAdmin, p.UserID)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var e ev
			if err := rows.Scan(&e.Action, &e.ResourceID, &e.CreatedAt); err == nil {
				events = append(events, e)
			}
		}
	}

	// Recent servers (last 6, most recently updated first).
	type srv struct {
		ID        string    `json:"id"`
		Name      string    `json:"name"`
		Game      string    `json:"game"`
		Version   string    `json:"version"`
		Status    string    `json:"status"`
		UpdatedAt time.Time `json:"updated_at"`
	}
	recentServers := []srv{}
	srows, err := d.pool.Query(ctx,
		`SELECT id, name, game, version, status, updated_at FROM servers
		 WHERE ($1::boolean OR org_id IN (SELECT org_id FROM memberships WHERE user_id=$2::uuid))
		 ORDER BY updated_at DESC LIMIT 6`, p.IsAdmin, p.UserID)
	if err == nil {
		defer srows.Close()
		for srows.Next() {
			var s srv
			if err := srows.Scan(&s.ID, &s.Name, &s.Game, &s.Version, &s.Status, &s.UpdatedAt); err == nil {
				recentServers = append(recentServers, s)
			}
		}
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"servers":        c,
			"nodes":          ns,
			"recent_jobs":    recentJobs,
			"recent_servers": recentServers,
			"activity":       events,
		},
	})
}

// handleHealth is the liveness/readiness endpoint.
func (d *deps) handleHealth(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := d.pool.Ping(ctx); err != nil {
		WriteJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "degraded", "db": "down"})
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
