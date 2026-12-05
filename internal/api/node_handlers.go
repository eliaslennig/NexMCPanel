package api

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/eliaslennig/NexMCPanel/internal/audit"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/internal/nodes"
)

type nodeView struct {
	ID            string     `json:"id"`
	OwnerID       string     `json:"owner_id,omitempty"`
	Name          string     `json:"name"`
	FQDN          string     `json:"fqdn"`
	DaemonPort    int        `json:"daemon_port"`
	Status        string     `json:"status"`
	AgentVersion  string     `json:"agent_version,omitempty"`
	OS            string     `json:"os,omitempty"`
	Arch          string     `json:"arch,omitempty"`
	CPUCores      *int       `json:"cpu_cores,omitempty"`
	MemoryBytes   *int64     `json:"memory_bytes,omitempty"`
	DiskBytes     *int64     `json:"disk_bytes,omitempty"`
	DiskUsedBytes *int64     `json:"disk_used_bytes,omitempty"`
	ServerCount   int        `json:"server_count"`
	LastSeenAt    *time.Time `json:"last_seen_at,omitempty"`
	EnrolledAt    *time.Time `json:"enrolled_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
}

const nodeColumns = `id, COALESCE(owner_id::text,''), name, fqdn, daemon_port, status,
	agent_version, os, arch, cpu_cores, memory_bytes, disk_bytes, disk_used_bytes,
	server_count, last_seen_at, enrolled_at, created_at`

func scanNode(row interface{ Scan(...any) error }) (*nodeView, error) {
	n := &nodeView{}
	var agentVer, osName, arch *string
	err := row.Scan(&n.ID, &n.OwnerID, &n.Name, &n.FQDN, &n.DaemonPort, &n.Status,
		&agentVer, &osName, &arch, &n.CPUCores, &n.MemoryBytes, &n.DiskBytes,
		&n.DiskUsedBytes, &n.ServerCount, &n.LastSeenAt, &n.EnrolledAt, &n.CreatedAt)
	if err != nil {
		return nil, err
	}
	if agentVer != nil {
		n.AgentVersion = *agentVer
	}
	if osName != nil {
		n.OS = *osName
	}
	if arch != nil {
		n.Arch = *arch
	}
	return n, nil
}

// nodeByID fetches a node view or returns nil.
func (d *deps) nodeByID(ctx context.Context, id string) (*nodeView, error) {
	row := d.pool.QueryRow(ctx,
		`SELECT `+nodeColumns+` FROM nodes WHERE id=$1`, id)
	n, err := scanNode(row)
	if err != nil {
		return nil, err
	}
	return n, nil
}

// handleListNodes returns nodes visible to the caller: all nodes for admins,
// otherwise only nodes they own.
func (d *deps) handleListNodes(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	rows, err := d.pool.Query(r.Context(),
		`SELECT `+nodeColumns+` FROM nodes
		 WHERE ($1::bool OR owner_id=$2::uuid)
		 ORDER BY created_at DESC`, p.IsAdmin, p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to list nodes")
		return
	}
	defer rows.Close()
	out := []nodeView{}
	for rows.Next() {
		n, err := scanNode(rows)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "scan error")
			return
		}
		// Attach live connection status.
		n.Status = liveStatus(d.hub, n.Status, n.ID)
		out = append(out, *n)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func liveStatus(hub *nodes.Hub, dbStatus, id string) string {
	if hub.IsOnline(id) {
		return "online"
	}
	if dbStatus == "online" {
		return "offline"
	}
	return dbStatus
}

// handleCreateNode registers a new node and returns the enrollment token once.
func (d *deps) handleCreateNode(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var req struct {
		Name       string `json:"name"`
		FQDN       string `json:"fqdn"`
		DaemonPort int    `json:"daemon_port"`
	}
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.FQDN = strings.TrimSpace(req.FQDN)
	if req.Name == "" || req.FQDN == "" {
		WriteError(w, http.StatusBadRequest, "name and fqdn are required")
		return
	}
	if req.DaemonPort == 0 {
		req.DaemonPort = 8081
	}
	if req.DaemonPort < 1 || req.DaemonPort > 65535 {
		WriteError(w, http.StatusBadRequest, "invalid daemon_port")
		return
	}

	token, err := auth.NewToken()
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to generate token")
		return
	}
	var id string
	err = d.pool.QueryRow(r.Context(),
		`INSERT INTO nodes (owner_id, name, fqdn, daemon_port, token_hash, status)
		 VALUES ($1, $2, $3, $4, $5, 'pending') RETURNING id`,
		p.UserID, req.Name, req.FQDN, req.DaemonPort, auth.TokenHash(token)).Scan(&id)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			WriteError(w, http.StatusConflict, "a node with this fqdn/port already exists")
			return
		}
		WriteError(w, http.StatusInternalServerError, "failed to create node")
		return
	}
	audit.Record(r.Context(), d.pool, r, p.UserID, "node.create", "node", id,
		map[string]any{"fqdn": req.FQDN})

	// Agents speak websocket; convert the panel's http(s) base URL.
	connectURL := d.cfg.PublicURL + "/api/v1/agent/connect"
	connectURL = strings.Replace(connectURL, "https://", "wss://", 1)
	connectURL = strings.Replace(connectURL, "http://", "ws://", 1)

	WriteJSON(w, http.StatusCreated, map[string]any{
		"data": map[string]any{
			"id":            id,
			"name":          req.Name,
			"fqdn":          req.FQDN,
			"daemon_port":   req.DaemonPort,
			"agent_token":   token, // shown once; store it in the agent config
			"connect_url":   connectURL,
			"data_dir_hint": d.cfg.AgentDataDirHint,
		},
	})
}

// handleGetNode returns a single node.
func (d *deps) handleGetNode(w http.ResponseWriter, r *http.Request) {
	id := PathID(r, "id")
	n, err := d.nodeByID(r.Context(), id)
	if err != nil {
		WriteError(w, http.StatusNotFound, "node not found")
		return
	}
	p := auth.FromContext(r.Context())
	if p == nil || (n.OwnerID != "" && n.OwnerID != p.UserID && !p.IsAdmin) || (n.OwnerID == "" && !p.IsAdmin) {
		WriteError(w, http.StatusForbidden, "not authorized")
		return
	}
	n.Status = liveStatus(d.hub, n.Status, n.ID)
	WriteJSON(w, http.StatusOK, map[string]any{"data": n})
}

// handleNodeStats returns rolling node metrics history (CPU, memory, disk)
// collected from agent heartbeats. Used for sparklines in the panel.
func (d *deps) handleNodeStats(w http.ResponseWriter, r *http.Request) {
	id := PathID(r, "id")
	n, err := d.nodeByID(r.Context(), id)
	if err != nil {
		WriteError(w, http.StatusNotFound, "node not found")
		return
	}
	p := auth.FromContext(r.Context())
	if p == nil || (n.OwnerID != "" && n.OwnerID != p.UserID && !p.IsAdmin) || (n.OwnerID == "" && !p.IsAdmin) {
		WriteError(w, http.StatusForbidden, "not authorized")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": d.hub.NodeMetricsHistory(id)})
}

// handleDeleteNode removes a node record (agents are disconnected first).
func (d *deps) handleDeleteNode(w http.ResponseWriter, r *http.Request) {
	id := PathID(r, "id")
	n, err := d.nodeByID(r.Context(), id)
	if err != nil {
		WriteError(w, http.StatusNotFound, "node not found")
		return
	}
	p := auth.FromContext(r.Context())
	if p == nil || (n.OwnerID != "" && n.OwnerID != p.UserID && !p.IsAdmin) || (n.OwnerID == "" && !p.IsAdmin) {
		WriteError(w, http.StatusForbidden, "not authorized")
		return
	}
	// Refuse to delete nodes with servers still assigned.
	var count int
	_ = d.pool.QueryRow(r.Context(),
		`SELECT count(*) FROM servers WHERE node_id=$1 AND status NOT IN ('stopped','error')`, id).Scan(&count)
	if count > 0 {
		WriteError(w, http.StatusConflict, "node still has active servers; migrate or delete them first")
		return
	}
	if conn := d.hub.Conn(id); conn != nil {
		_ = conn.Conn.Close(websocket.StatusNormalClosure, "node deleted")
	}
	_, err = d.pool.Exec(r.Context(), `DELETE FROM nodes WHERE id=$1`, id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to delete node")
		return
	}
	audit.Record(r.Context(), d.pool, r, p.UserID, "node.delete", "node", id, nil)
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// handleRotateNodeToken issues a new agent token, invalidating the old one.
func (d *deps) handleRotateNodeToken(w http.ResponseWriter, r *http.Request) {
	id := PathID(r, "id")
	n, err := d.nodeByID(r.Context(), id)
	if err != nil {
		WriteError(w, http.StatusNotFound, "node not found")
		return
	}
	p := auth.FromContext(r.Context())
	if p == nil || (n.OwnerID != "" && n.OwnerID != p.UserID && !p.IsAdmin) || (n.OwnerID == "" && !p.IsAdmin) {
		WriteError(w, http.StatusForbidden, "not authorized")
		return
	}
	token, err := auth.NewToken()
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to generate token")
		return
	}
	_, err = d.pool.Exec(r.Context(),
		`UPDATE nodes SET token_hash=$2, status='pending', updated_at=now() WHERE id=$1`,
		id, auth.TokenHash(token))
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to rotate token")
		return
	}
	if conn := d.hub.Conn(id); conn != nil {
		_ = conn.Conn.Close(websocket.StatusNormalClosure, "token rotated")
	}
	audit.Record(r.Context(), d.pool, r, p.UserID, "node.token_rotate", "node", id, nil)
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"agent_token": token}})
}

// handleAgentConnect is the WebSocket endpoint agents dial into.
// Auth: Authorization: Bearer <node-token> and X-Nex-Node: <node-uuid>.
func (d *deps) handleAgentConnect(w http.ResponseWriter, r *http.Request) {
	nodeID := r.Header.Get("X-Nex-Node")
	authz := r.Header.Get("Authorization")
	if !strings.HasPrefix(authz, "Bearer ") || nodeID == "" {
		WriteError(w, http.StatusUnauthorized, "missing agent credentials")
		return
	}
	token := strings.TrimPrefix(authz, "Bearer ")
	ok, err := nodes.NodeTokenOK(r.Context(), d.pool, nodeID, token)
	if err != nil || !ok {
		WriteError(w, http.StatusUnauthorized, "invalid node credentials")
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true, // agent auth is via header token, not Origin
	})
	if err != nil {
		return
	}

	// Reconnects must not leak server->agent routing state; hub handles it.
	d.hub.ServeAgent(r.Context(), nodeID, conn, nil)
}
