package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/eliaslennig/NexMCPanel/internal/audit"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/internal/jobs"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
	"github.com/jackc/pgx/v5"
)

type serverView struct {
	ID                     string            `json:"id"`
	NodeID                 string            `json:"node_id,omitempty"`
	OwnerID                string            `json:"owner_id"`
	Name                   string            `json:"name"`
	Description            string            `json:"description"`
	Game                   string            `json:"game"`
	Version                string            `json:"version"`
	Status                 string            `json:"status"`
	MemoryMB               int               `json:"memory_mb"`
	MemoryMinMB            int               `json:"memory_min_mb"`
	CPUPercent             int               `json:"cpu_percent"`
	DiskMB                 int               `json:"disk_mb"`
	Ports                  []int             `json:"ports"`
	Env                    map[string]string `json:"env"`
	TemplateID             string            `json:"template_id,omitempty"`
	Network                string            `json:"network"`
	BackupIntervalMin      int               `json:"backup_interval_min"`
	BackupKeep             int               `json:"backup_keep"`
	BackupWorldOnly        bool              `json:"backup_world_only"`
	AutoRestart            bool              `json:"auto_restart"`
	AutoRestartIntervalMin int               `json:"auto_restart_interval_min"`
	AutoRestartWarnMin     int               `json:"auto_restart_warn_min"`
	WebhookURL             string            `json:"webhook_url"`
	PluginsAutoUpdate      bool              `json:"plugins_auto_update"`
	CreatedAt              time.Time         `json:"created_at"`
	UpdatedAt              time.Time         `json:"updated_at"`
	StartedAt              *time.Time        `json:"started_at,omitempty"`
	StoppedAt              *time.Time        `json:"stopped_at,omitempty"`
}

const serverColumns = `id, COALESCE(node_id::text,''), owner_id, name, description,
	game, version, status, memory_mb, memory_min_mb, cpu_percent, disk_mb, ports, env,
	COALESCE(template_id::text,''), network, backup_interval_min, backup_keep, backup_world_only,
	auto_restart, auto_restart_interval_min, auto_restart_warn_min, webhook_url, plugins_auto_update,
	created_at, updated_at, started_at, stopped_at`

func scanServer(row interface{ Scan(...any) error }) (*serverView, error) {
	s := &serverView{}
	var ports []int32
	var envJSON []byte
	err := row.Scan(&s.ID, &s.NodeID, &s.OwnerID, &s.Name, &s.Description,
		&s.Game, &s.Version, &s.Status, &s.MemoryMB, &s.MemoryMinMB, &s.CPUPercent, &s.DiskMB,
		&ports, &envJSON, &s.TemplateID, &s.Network, &s.BackupIntervalMin, &s.BackupKeep, &s.BackupWorldOnly,
		&s.AutoRestart, &s.AutoRestartIntervalMin, &s.AutoRestartWarnMin, &s.WebhookURL, &s.PluginsAutoUpdate,
		&s.CreatedAt, &s.UpdatedAt, &s.StartedAt, &s.StoppedAt)
	if err != nil {
		return nil, err
	}
	s.Ports = make([]int, 0, len(ports))
	for _, p := range ports {
		s.Ports = append(s.Ports, int(p))
	}
	if len(envJSON) > 0 {
		_ = json.Unmarshal(envJSON, &s.Env)
	}
	if s.Env == nil {
		s.Env = map[string]string{}
	}
	return s, nil
}

// loadServer fetches a server row; returns (nil, nil) when not found.
func (d *deps) loadServer(ctx context.Context, id string) (*serverView, error) {
	row := d.pool.QueryRow(ctx, `SELECT `+serverColumns+` FROM servers WHERE id=$1`, id)
	s, err := scanServer(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return s, err
}

// checkNodeMemoryCapacity ensures that adding extraMB to a node's allocated
// server memory stays within the RAM the node last reported via heartbeat.
// Nodes that have not reported memory yet (0) are not limited.
func (d *deps) checkNodeMemoryCapacity(ctx context.Context, nodeID string, extraMB int) error {
	var nodeMemBytes, allocatedMB int64
	err := d.pool.QueryRow(ctx,
		`SELECT COALESCE(n.memory_bytes,0),
			(SELECT COALESCE(SUM(s.memory_mb),0) FROM servers s WHERE s.node_id=n.id)
		 FROM nodes n WHERE n.id=$1::uuid`, nodeID).Scan(&nodeMemBytes, &allocatedMB)
	if err != nil {
		return fmt.Errorf("failed to check node capacity")
	}
	if nodeMemBytes <= 0 {
		return nil
	}
	nodeMB := nodeMemBytes / (1024 * 1024)
	if allocatedMB+int64(extraMB) > nodeMB {
		return fmt.Errorf("node has %d MB RAM; %d MB already allocated by servers, cannot add %d MB",
			nodeMB, allocatedMB, extraMB)
	}
	return nil
}

// ---- CRUD ------------------------------------------------------------------

func (d *deps) handleListServers(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	statusFilter := r.URL.Query().Get("status")

	// Admins see every server; regular users see owned + granted servers.
	rows, err := d.pool.Query(r.Context(),
		`SELECT `+serverColumns+` FROM servers s
		 WHERE ($1::bool OR s.owner_id=$2::uuid
		        OR EXISTS (SELECT 1 FROM server_members m WHERE m.server_id=s.id AND m.user_id=$2::uuid))
		   AND ($3='' OR s.status=$3)
		 ORDER BY s.created_at DESC LIMIT 500`,
		p.IsAdmin, p.UserID, statusFilter)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to list servers")
		return
	}
	defer rows.Close()
	out := []serverView{}
	for rows.Next() {
		s, err := scanServer(rows)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "scan error")
			return
		}
		out = append(out, *s)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

type createServerRequest struct {
	Name        string            `json:"name"`
	Description string            `json:"description"`
	NodeID      string            `json:"node_id"`
	TemplateID  string            `json:"template_id"`
	Version     string            `json:"version"`
	MemoryMB    int               `json:"memory_mb"`
	MemoryMinMB int               `json:"memory_min_mb"`
	CPUPercent  int               `json:"cpu_percent"`
	DiskMB      int               `json:"disk_mb"`
	Ports       []int             `json:"ports"`
	Env         map[string]string `json:"env"`
}

func (d *deps) handleCreateServer(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !p.IsAdmin {
		WriteError(w, http.StatusForbidden, "only administrators can create servers")
		return
	}
	var req createServerRequest
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len(req.Name) > 64 {
		WriteError(w, http.StatusBadRequest, "name must be 1-64 characters")
		return
	}

	// Load template.
	var (
		tplGame, tplName, tplVersion, tplImage, tplStartup string
		installStepsJSON                                   []byte
		envDefaultsJSON                                    []byte
		defPort, defMem, defCPU, defDisk                   int
	)
	err := d.pool.QueryRow(r.Context(),
		`SELECT game, name, version, image, startup, install_steps, env_defaults,
		 default_port, memory_mb, cpu_percent, disk_mb
		 FROM templates WHERE id=$1`, req.TemplateID).
		Scan(&tplGame, &tplName, &tplVersion, &tplImage, &tplStartup,
			&installStepsJSON, &envDefaultsJSON, &defPort, &defMem, &defCPU, &defDisk)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "template not found")
		return
	}
	_ = tplName

	version := req.Version
	if version == "" {
		version = tplVersion
	}
	// Install steps may pin a version; if the user overrides, substitute it.
	var steps []agentprotocol.InstallStep
	_ = json.Unmarshal(installStepsJSON, &steps)
	for i := range steps {
		if steps[i].Version == "${VERSION}" || steps[i].Version == "" {
			steps[i].Version = version
		}
	}

	memoryMB := req.MemoryMB
	if memoryMB <= 0 {
		memoryMB = defMem
	}
	if memoryMB < 128 || memoryMB > 65536 {
		WriteError(w, http.StatusBadRequest, "memory_mb must be 128-65536")
		return
	}
	memoryMinMB := req.MemoryMinMB
	if memoryMinMB < 0 || memoryMinMB > memoryMB {
		WriteError(w, http.StatusBadRequest, "memory_min_mb must be 0 (unset) or between 128 and memory_mb")
		return
	}
	if memoryMinMB > 0 && memoryMinMB < 128 {
		WriteError(w, http.StatusBadRequest, "memory_min_mb must be >= 128 when set")
		return
	}
	// CPU scales with allocated RAM (~1 core per 4 GiB, min 1 core) unless
	// the caller picked a value explicitly; never below the template
	// default, and capped by the node's core count below.
	cpu := req.CPUPercent
	if cpu <= 0 {
		cpu = defCPU
		if scaled := (memoryMB + 4095) / 4096 * 100; scaled > cpu {
			cpu = scaled
		}
		if cpu < 100 {
			cpu = 100
		}
	}
	if cpu < 10 || cpu > 1600 {
		WriteError(w, http.StatusBadRequest, "cpu_percent must be 10-1600")
		return
	}
	diskMB := req.DiskMB
	if diskMB <= 0 {
		diskMB = defDisk
	}
	if diskMB < 512 {
		WriteError(w, http.StatusBadRequest, "disk_mb must be >= 512")
		return
	}

	// Node required.
	if req.NodeID == "" {
		WriteError(w, http.StatusBadRequest, "node_id is required")
		return
	}
	var nodeOwnerID *string
	var nodeCores int
	err = d.pool.QueryRow(r.Context(),
		`SELECT owner_id::text, COALESCE(cpu_cores,0) FROM nodes WHERE id=$1`, req.NodeID).
		Scan(&nodeOwnerID, &nodeCores)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "node not found")
		return
	}
	if nodeCores > 0 && cpu > nodeCores*100 {
		cpu = nodeCores * 100
	}
	if nodeOwnerID != nil && *nodeOwnerID != "" && *nodeOwnerID != p.UserID && !p.IsAdmin {
		WriteError(w, http.StatusForbidden, "node belongs to a different user")
		return
	}
	if err := d.checkNodeMemoryCapacity(r.Context(), req.NodeID, memoryMB); err != nil {
		WriteError(w, http.StatusConflict, err.Error())
		return
	}

	// Merge env: template defaults then user overrides (validated keys only).
	env := map[string]string{}
	var defEnv map[string]string
	_ = json.Unmarshal(envDefaultsJSON, &defEnv)
	for k, v := range defEnv {
		env[k] = v
	}
	for k, v := range req.Env {
		if !validEnvKey(k) {
			WriteError(w, http.StatusBadRequest, "invalid env key: "+k)
			return
		}
		env[k] = v
	}
	env["VERSION"] = version
	env["MEMORY_MB"] = strconv.Itoa(memoryMB)

	// Ports: use provided or allocate one free port on the node.
	ports := req.Ports
	if len(ports) == 0 {
		port, err := d.allocatePort(r.Context(), req.NodeID, defPort)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "failed to allocate port: "+err.Error())
			return
		}
		ports = []int{port}
	} else {
		for _, pt := range ports {
			if pt < 1 || pt > 65535 {
				WriteError(w, http.StatusBadRequest, "invalid port")
				return
			}
		}
	}
	env["PORT"] = strconv.Itoa(ports[0])

	// Unique server name per user.
	var nameCount int
	_ = d.pool.QueryRow(r.Context(),
		`SELECT count(*) FROM servers WHERE owner_id=$1 AND lower(name)=lower($2)`,
		p.UserID, req.Name).Scan(&nameCount)
	if nameCount > 0 {
		WriteError(w, http.StatusConflict, "a server with this name already exists")
		return
	}

	var id string
	err = d.pool.QueryRow(r.Context(),
		`INSERT INTO servers (node_id, owner_id, template_id, name, description,
		 game, version, status, memory_mb, memory_min_mb, cpu_percent, disk_mb, ports, env)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,'installing',$8,$13,$9,$10,$11,$12::jsonb)
		 RETURNING id`,
		req.NodeID, p.UserID, req.TemplateID, req.Name, req.Description,
		tplGame, version, memoryMB, cpu, diskMB, ports, mustJSON(env), memoryMinMB).Scan(&id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to create server")
		return
	}

	// Enqueue install job.
	job, err := d.enqueueServerJob(r.Context(), jobs.TypeServerInstall, id, req.NodeID, p.UserID, map[string]string{})
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to enqueue install job")
		return
	}
	audit.Record(r.Context(), d.pool, r, p.UserID, "server.create", "server", id,
		map[string]any{"name": req.Name, "node": req.NodeID, "job": job.ID})

	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{
		"id": id, "status": "installing", "job_id": job.ID,
	}})
}

func validEnvKey(k string) bool {
	if len(k) == 0 || len(k) > 64 {
		return false
	}
	for i, r := range k {
		ok := r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z' || r == '_'
		if i > 0 && r >= '0' && r <= '9' {
			ok = true
		}
		if !ok {
			return false
		}
	}
	return true
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// allocatePort finds a free port on the node starting at preferred, scanning
// upward within the ephemeral range 25565-35565.
func (d *deps) allocatePort(ctx context.Context, nodeID string, preferred int) (int, error) {
	if preferred < 1024 || preferred > 65535 {
		preferred = 25565
	}
	rows, err := d.pool.Query(ctx,
		`SELECT unnest(ports) FROM servers WHERE node_id=$1`, nodeID)
	if err != nil {
		return 0, err
	}
	used := map[int]bool{}
	for rows.Next() {
		var p int
		if err := rows.Scan(&p); err == nil {
			used[p] = true
		}
	}
	rows.Close()
	for p := preferred; p < preferred+10000 && p <= 65535; p++ {
		if !used[p] {
			return p, nil
		}
	}
	return 0, errors.New("no free ports on node")
}

func (d *deps) handleGetServer(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "view")
	if !ok {
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": s})
}

type updateServerRequest struct {
	Name                   *string            `json:"name"`
	Description            *string            `json:"description"`
	Network                *string            `json:"network"`
	MemoryMB               *int               `json:"memory_mb"`
	MemoryMinMB            *int               `json:"memory_min_mb"`
	Ports                  *[]int             `json:"ports"`
	BackupIntervalMin      *int               `json:"backup_interval_min"`
	BackupKeep             *int               `json:"backup_keep"`
	BackupWorldOnly        *bool              `json:"backup_world_only"`
	AutoRestart            *bool              `json:"auto_restart"`
	AutoRestartIntervalMin *int               `json:"auto_restart_interval_min"`
	AutoRestartWarnMin     *int               `json:"auto_restart_warn_min"`
	WebhookURL             *string            `json:"webhook_url"`
	PluginsAutoUpdate      *bool              `json:"plugins_auto_update"`
	Env                    *map[string]string `json:"env"`
}

func (d *deps) handleUpdateServer(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "settings")
	if !ok {
		return
	}
	var req updateServerRequest
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" || len(name) > 64 {
			WriteError(w, http.StatusBadRequest, "invalid name")
			return
		}
		var dup int
		_ = d.pool.QueryRow(r.Context(),
			`SELECT count(*) FROM servers WHERE owner_id=$1 AND lower(name)=lower($2) AND id<>$3`,
			s.OwnerID, name, s.ID).Scan(&dup)
		if dup > 0 {
			WriteError(w, http.StatusConflict, "name already in use")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET name=$2, updated_at=now() WHERE id=$1`, s.ID, name)
	}
	if req.Description != nil {
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET description=$2, updated_at=now() WHERE id=$1`, s.ID, *req.Description)
	}
	if req.MemoryMB != nil {
		if *req.MemoryMB < 128 || *req.MemoryMB > 65536 {
			WriteError(w, http.StatusBadRequest, "memory_mb must be 128-65536")
			return
		}
		// Only increases consume extra capacity; the server's own current
		// allocation is already counted in the node's sum.
		if extra := *req.MemoryMB - s.MemoryMB; extra > 0 {
			if err := d.checkNodeMemoryCapacity(r.Context(), s.NodeID, extra); err != nil {
				WriteError(w, http.StatusConflict, err.Error())
				return
			}
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET memory_mb=$2, updated_at=now() WHERE id=$1`, s.ID, *req.MemoryMB)
	}
	if req.Network != nil {
		net := strings.TrimSpace(*req.Network)
		if len(net) > 64 {
			WriteError(w, http.StatusBadRequest, "network name too long")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET network=$2, updated_at=now() WHERE id=$1`, s.ID, net)
	}
	if req.BackupIntervalMin != nil {
		v := *req.BackupIntervalMin
		if v != 0 && (v < 60 || v > 525600) {
			WriteError(w, http.StatusBadRequest, "backup_interval_min must be 0 (off) or 60-525600")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET backup_interval_min=$2, updated_at=now() WHERE id=$1`, s.ID, v)
	}
	if req.BackupKeep != nil {
		v := *req.BackupKeep
		if v < 0 || v > 365 {
			WriteError(w, http.StatusBadRequest, "backup_keep must be 0-365")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET backup_keep=$2, updated_at=now() WHERE id=$1`, s.ID, v)
	}
	if req.BackupWorldOnly != nil {
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET backup_world_only=$2, updated_at=now() WHERE id=$1`, s.ID, *req.BackupWorldOnly)
	}
	if req.AutoRestart != nil {
		if *req.AutoRestart {
			// Arm the schedule from now so the first restart happens one
			// full interval later, not immediately.
			_, _ = d.pool.Exec(r.Context(),
				`UPDATE servers SET auto_restart=true, last_auto_restart_at=now(), updated_at=now() WHERE id=$1`, s.ID)
		} else {
			_, _ = d.pool.Exec(r.Context(),
				`UPDATE servers SET auto_restart=false, updated_at=now() WHERE id=$1`, s.ID)
		}
	}
	if req.AutoRestartIntervalMin != nil {
		v := *req.AutoRestartIntervalMin
		if v < 60 || v > 43200 {
			WriteError(w, http.StatusBadRequest, "auto_restart_interval_min must be 60-43200")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET auto_restart_interval_min=$2, updated_at=now() WHERE id=$1`, s.ID, v)
	}
	if req.AutoRestartWarnMin != nil {
		v := *req.AutoRestartWarnMin
		if v < 0 || v > 120 {
			WriteError(w, http.StatusBadRequest, "auto_restart_warn_min must be 0-120")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET auto_restart_warn_min=$2, updated_at=now() WHERE id=$1`, s.ID, v)
	}
	if req.WebhookURL != nil {
		u := strings.TrimSpace(*req.WebhookURL)
		if len(u) > 2048 {
			WriteError(w, http.StatusBadRequest, "webhook_url too long")
			return
		}
		if u != "" && !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://") {
			WriteError(w, http.StatusBadRequest, "webhook_url must start with http(s)://")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET webhook_url=$2, updated_at=now() WHERE id=$1`, s.ID, u)
	}
	if req.PluginsAutoUpdate != nil {
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET plugins_auto_update=$2, updated_at=now() WHERE id=$1`, s.ID, *req.PluginsAutoUpdate)
	}
	if req.MemoryMinMB != nil {
		min := *req.MemoryMinMB
		max := s.MemoryMB
		if req.MemoryMB != nil {
			max = *req.MemoryMB
		}
		if min < 0 || min > max || (min > 0 && min < 128) {
			WriteError(w, http.StatusBadRequest, "memory_min_mb must be 0 (unset) or between 128 and memory_mb")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET memory_min_mb=$2, updated_at=now() WHERE id=$1`, s.ID, min)
	}
	if req.Ports != nil {
		ports := *req.Ports
		if len(ports) == 0 {
			WriteError(w, http.StatusBadRequest, "at least one port is required")
			return
		}
		seen := map[int]bool{}
		for _, pt := range ports {
			if pt < 1 || pt > 65535 {
				WriteError(w, http.StatusBadRequest, "invalid port")
				return
			}
			if seen[pt] {
				WriteError(w, http.StatusBadRequest, "duplicate port")
				return
			}
			seen[pt] = true
		}
		if s.NodeID == "" {
			WriteError(w, http.StatusConflict, "server has no node assigned")
			return
		}
		// Ensure no other server on the same node uses any of these ports.
		rows, err := d.pool.Query(r.Context(),
			`SELECT unnest(ports) FROM servers WHERE node_id=$1 AND id<>$2`, s.NodeID, s.ID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "failed to check port conflicts")
			return
		}
		used := map[int]bool{}
		for rows.Next() {
			var p int
			if err := rows.Scan(&p); err == nil {
				used[p] = true
			}
		}
		rows.Close()
		for _, pt := range ports {
			if used[pt] {
				WriteError(w, http.StatusConflict, fmt.Sprintf("port %d is already used on this node", pt))
				return
			}
		}
		_, err = d.pool.Exec(r.Context(), `UPDATE servers SET ports=$2, updated_at=now() WHERE id=$1`, s.ID, ports)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "failed to update ports")
			return
		}
		// Keep primary PORT env in sync. If env is also being updated, patch PORT
		// into that payload; otherwise update env directly.
		if req.Env != nil {
			(*req.Env)["PORT"] = strconv.Itoa(ports[0])
		} else {
			env := map[string]string{}
			for k, v := range s.Env {
				env[k] = v
			}
			env["PORT"] = strconv.Itoa(ports[0])
			_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET env=$2::jsonb, updated_at=now() WHERE id=$1`, s.ID, mustJSON(env))
		}
	}
	if req.Env != nil {
		for k := range *req.Env {
			if !validEnvKey(k) {
				WriteError(w, http.StatusBadRequest, "invalid env key: "+k)
				return
			}
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET env=$2::jsonb, updated_at=now() WHERE id=$1`, s.ID, mustJSON(*req.Env))
	}
	updated, err := d.loadServer(r.Context(), s.ID)
	if err != nil || updated == nil {
		WriteError(w, http.StatusInternalServerError, "failed to reload server")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": updated})
}

// handleDeleteServer enqueues a delete job; the row is removed when the agent
// confirms (see hub job result handler). Pass ?confirm=<server-name> to guard
// against accidental deletion.
func (d *deps) handleDeleteServer(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "delete")
	if !ok {
		return
	}
	if s.Status == "installing" || s.Status == "starting" {
		WriteError(w, http.StatusConflict, "cannot delete a server while it is "+s.Status)
		return
	}
	if q := r.URL.Query().Get("confirm"); q == "" || q != s.Name {
		WriteError(w, http.StatusBadRequest, "pass ?confirm=<server name> to delete")
		return
	}
	job, err := d.enqueueServerJob(r.Context(), jobs.TypeServerDelete, s.ID, s.NodeID,
		auth.FromContext(r.Context()).UserID, map[string]string{})
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to enqueue delete job")
		return
	}
	_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET status='stopping', updated_at=now() WHERE id=$1`, s.ID)
	audit.Record(r.Context(), d.pool, r, auth.FromContext(r.Context()).UserID,
		"server.delete", "server", s.ID, map[string]any{"job": job.ID})
	WriteJSON(w, http.StatusAccepted, map[string]any{"data": map[string]any{"job_id": job.ID}})
}

// ---- lifecycle -------------------------------------------------------------

var lifecycleJobs = map[string]string{
	"start":   jobs.TypeServerStart,
	"stop":    jobs.TypeServerStop,
	"restart": jobs.TypeServerRestart,
	"kill":    jobs.TypeServerKill,
}

// allowedFrom defines valid source states per action.
var allowedFrom = map[string][]string{
	"start":   {"stopped", "crashed", "error"},
	"stop":    {"running", "starting"},
	"restart": {"running", "stopped"},
	"kill":    {"running", "starting", "stopping"},
}

func (d *deps) handleLifecycle(w http.ResponseWriter, r *http.Request, action string) {
	s, _, ok := d.requireServerPerm(w, r, "power")
	if !ok {
		return
	}
	jobType, known := lifecycleJobs[action]
	if !known {
		WriteError(w, http.StatusBadRequest, "unknown action")
		return
	}
	allowed := false
	for _, st := range allowedFrom[action] {
		if s.Status == st {
			allowed = true
			break
		}
	}
	if !allowed {
		WriteError(w, http.StatusConflict, fmt.Sprintf("cannot %s a server in state %q", action, s.Status))
		return
	}
	if s.NodeID == "" {
		WriteError(w, http.StatusConflict, "server is not assigned to a node")
		return
	}

	// Optimistic state transition to prevent conflicting operations.
	newStatus := map[string]string{
		"start": "starting", "stop": "stopping", "restart": "starting", "kill": "stopping",
	}[action]
	tag, err := d.pool.Exec(r.Context(),
		`UPDATE servers SET status=$2, updated_at=now() WHERE id=$1 AND status=$3`,
		s.ID, newStatus, s.Status)
	if err != nil || tag.RowsAffected() == 0 {
		WriteError(w, http.StatusConflict, "server state changed; retry")
		return
	}

	job, err := d.enqueueServerJob(r.Context(), jobType, s.ID, s.NodeID,
		auth.FromContext(r.Context()).UserID, map[string]string{})
	if err != nil {
		// Roll back optimistic status.
		_, _ = d.pool.Exec(r.Context(), `UPDATE servers SET status=$2, updated_at=now() WHERE id=$1`, s.ID, s.Status)
		WriteError(w, http.StatusInternalServerError, "failed to enqueue job")
		return
	}
	audit.Record(r.Context(), d.pool, r, auth.FromContext(r.Context()).UserID,
		"server."+action, "server", s.ID, map[string]any{"job": job.ID})
	WriteJSON(w, http.StatusAccepted, map[string]any{"data": map[string]any{"job_id": job.ID, "status": newStatus}})
}

// enqueueServerJob loads the full server+template spec and enqueues a job.
func (d *deps) enqueueServerJob(ctx context.Context, jobType, serverID, nodeID, userID string, params map[string]string) (*jobs.Job, error) {
	s, err := d.loadServer(ctx, serverID)
	if err != nil || s == nil {
		return nil, errors.New("server not found")
	}
	spec, err := d.buildServerSpec(ctx, s)
	if err != nil {
		return nil, err
	}
	payload, _ := json.Marshal(map[string]any{
		"server": spec,
		"params": params,
	})
	return jobs.Enqueue(ctx, d.pool, &jobs.Job{
		Type: jobType, Payload: payload, ServerID: serverID,
		NodeID: nodeID, CreatedBy: userID,
	})
}

// buildServerSpec assembles the agent-facing runtime spec for a server.
func (d *deps) buildServerSpec(ctx context.Context, s *serverView) (*agentprotocol.ServerSpec, error) {
	var tplID *string
	if s.TemplateID != "" {
		tplID = &s.TemplateID
	}
	var image, startup string
	var installSteps []byte
	var udpPorts []int32
	err := d.pool.QueryRow(ctx,
		`SELECT image, startup, install_steps, udp_ports FROM templates WHERE id=$1`, s.TemplateID).
		Scan(&image, &startup, &installSteps, &udpPorts)
	if err != nil {
		return nil, fmt.Errorf("template lookup: %w", err)
	}
	_ = tplID

	var steps []agentprotocol.InstallStep
	_ = json.Unmarshal(installSteps, &steps)

	// Keep runtime env consistent with current server settings.
	env := map[string]string{}
	for k, v := range s.Env {
		env[k] = v
	}
	env["MEMORY_MB"] = strconv.Itoa(s.MemoryMB)
	env["VERSION"] = s.Version
	if len(s.Ports) > 0 {
		env["PORT"] = strconv.Itoa(s.Ports[0])
	}

	// Dir is intentionally left empty: the agent owns its data directory
	// layout so paths are correct on any host OS.
	return &agentprotocol.ServerSpec{
		ID: s.ID, Name: s.Name, Game: s.Game, Version: s.Version,
		TemplateID: s.TemplateID, MemoryMB: s.MemoryMB, MemoryMinMB: s.MemoryMinMB, CPUPercent: s.CPUPercent,
		DiskMB: s.DiskMB, Ports: s.Ports,
		Startup: startup, Image: image, Dir: "",
		ContainerID: "", InstallSteps: steps, WorkDir: "/data",
		UDPPorts: intSlice(udpPorts),
		Env:      env,
	}, nil
}

// ---- console ---------------------------------------------------------------

// handleConsoleWS streams server logs and accepts console commands.
func (d *deps) handleConsoleWS(w http.ResponseWriter, r *http.Request) {
	s, perms, ok := d.requireServerPerm(w, r, "view")
	if !ok {
		return
	}
	if s.NodeID == "" || !d.hub.IsOnline(s.NodeID) {
		WriteError(w, http.StatusConflict, "node agent is not connected")
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer conn.CloseNow()

	logCh, unsub := d.hub.SubscribeLogs(s.ID)
	defer unsub()

	// Send recent history first (ring buffer kept by the hub).
	for _, line := range d.hub.RecentLogs(s.ID, 200) {
		payload, _ := json.Marshal(line)
		_ = conn.Write(r.Context(), websocket.MessageText, payload)
	}

	// Writer: forward log lines.
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-r.Context().Done():
				return
			case line, ok := <-logCh:
				if !ok {
					return
				}
				payload, _ := json.Marshal(line)
				wctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
				err := conn.Write(wctx, websocket.MessageText, payload)
				cancel()
				if err != nil {
					return
				}
			}
		}
	}()

	// Reader: console commands from the browser.
	for {
		_, data, err := conn.Read(r.Context())
		if err != nil {
			return
		}
		var msg struct {
			Type string `json:"type"`
			Line string `json:"line"`
		}
		if err := json.Unmarshal(data, &msg); err != nil {
			continue
		}
		if msg.Type == "command" {
			if !hasPerm(perms, "console") {
				payload, _ := json.Marshal(map[string]string{"type": "error", "message": "missing console permission"})
				_ = conn.Write(r.Context(), websocket.MessageText, payload)
				continue
			}
			line := strings.TrimRight(msg.Line, "\r\n")
			if len(line) > 512 {
				line = line[:512]
			}
			if err := d.hub.SendStdin(s.NodeID, s.ID, line); err != nil {
				payload, _ := json.Marshal(map[string]string{"type": "error", "message": err.Error()})
				_ = conn.Write(r.Context(), websocket.MessageText, payload)
			}
		}
	}
}

// ---- files -----------------------------------------------------------------

type fileListResponse struct {
	Path    string                  `json:"path"`
	Entries []agentprotocol.FSEntry `json:"entries"`
}

// isPlayerFile reports whether a server-relative path targets the ops or
// whitelist JSON, which are governed by the "players" permission.
func isPlayerFile(relPath string) bool {
	base := strings.ToLower(filepath.Base(relPath))
	return base == "ops.json" || base == "whitelist.json"
}

func (d *deps) handleFileOp(w http.ResponseWriter, r *http.Request, op string) {
	relPath := r.URL.Query().Get("path")
	if relPath == "" {
		relPath = "."
	}
	// Read operations need "view"; mutations need "files", except the player
	// lists which require the dedicated "players" permission.
	need := "files"
	switch op {
	case "list", "read":
		need = "view"
	default:
		if isPlayerFile(relPath) {
			need = "players"
		}
	}
	s, _, ok := d.requireServerPerm(w, r, need)
	if !ok {
		return
	}
	if s.NodeID == "" || !d.hub.IsOnline(s.NodeID) {
		WriteError(w, http.StatusConflict, "node agent is not connected")
		return
	}
	if strings.ContainsRune(relPath, 0) || filepath.IsAbs(relPath) || strings.HasPrefix(relPath, "../") {
		WriteError(w, http.StatusBadRequest, "invalid path")
		return
	}
	req := &agentprotocol.FSRequest{
		ID:       fmt.Sprintf("fs-%d", time.Now().UnixNano()),
		ServerID: s.ID,
		Op:       op,
		Path:     relPath,
	}
	var body struct {
		Content string `json:"content"`  // base64 for write
		NewPath string `json:"new_path"` // rename target
	}
	if r.Method == http.MethodPut || r.Method == http.MethodPost {
		// File writes carry base64 payloads far beyond DecodeJSON's 1 MiB
		// cap; decode with a dedicated limit and surface errors instead of
		// silently writing an empty file.
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<20))
		if err := dec.Decode(&body); err != nil {
			WriteError(w, http.StatusBadRequest, "invalid request body: "+err.Error())
			return
		}
		req.Content = body.Content
		req.NewPath = body.NewPath
	}

	res, err := d.hub.FSRequest(r.Context(), s.NodeID, req, 30*time.Second)
	if err != nil {
		WriteError(w, http.StatusBadGateway, "file operation failed: "+err.Error())
		return
	}
	if !res.OK {
		WriteError(w, http.StatusBadRequest, res.Error)
		return
	}

	switch op {
	case "list":
		WriteJSON(w, http.StatusOK, map[string]any{"data": fileListResponse{Path: relPath, Entries: res.Entries}})
	case "read":
		data, err := base64.StdEncoding.DecodeString(res.Content)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "invalid file data from agent")
			return
		}
		if r.URL.Query().Get("download") == "1" {
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filepath.Base(relPath)))
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(data)
			return
		}
		WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
			"path": relPath, "content": res.Content, "size": res.Size,
		}})
	default:
		WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
	}
}

// handleFileSearch runs a recursive filename search on the node and returns
// matching paths relative to the server root.
func (d *deps) handleFileSearch(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "view")
	if !ok {
		return
	}
	if s.NodeID == "" || !d.hub.IsOnline(s.NodeID) {
		WriteError(w, http.StatusConflict, "node agent is not connected")
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" || len(q) > 128 {
		WriteError(w, http.StatusBadRequest, "q must be 1-128 characters")
		return
	}
	base := r.URL.Query().Get("path")
	if base == "" {
		base = "."
	}
	res, err := d.hub.FSRequest(r.Context(), s.NodeID, &agentprotocol.FSRequest{
		ID: fmt.Sprintf("fs-%d", time.Now().UnixNano()), ServerID: s.ID,
		Op: "search", Path: base, Pattern: q,
	}, 30*time.Second)
	if err != nil {
		WriteError(w, http.StatusBadGateway, "search failed: "+err.Error())
		return
	}
	if !res.OK {
		WriteError(w, http.StatusBadRequest, res.Error)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"entries": res.Entries}})
}

// ---- stats ------------------------------------------------------------------

// handleServerStats returns the latest agent-reported resource usage plus the
// server's lifecycle state. Used by the panel overview tab.
func (d *deps) handleServerStats(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "view")
	if !ok {
		return
	}
	out := map[string]any{
		"status": s.Status, "ports": s.Ports,
	}
	var containerID string
	_ = d.pool.QueryRow(r.Context(),
		`SELECT COALESCE(container_id,'') FROM servers WHERE id=$1`, s.ID).Scan(&containerID)
	out["container_id"] = containerID
	if st, ok := d.hub.LatestServerStats(s.ID); ok {
		out["stats"] = st
	}
	out["history"] = d.hub.ServerMetricsHistory(s.ID)
	WriteJSON(w, http.StatusOK, out)
}

// intSlice converts a pgx int32 slice (e.g. INTEGER[]) to []int.
func intSlice(in []int32) []int {
	if len(in) == 0 {
		return nil
	}
	out := make([]int, len(in))
	for i, v := range in {
		out[i] = int(v)
	}
	return out
}

// ---- helpers used by other handler files ------------------------------------
