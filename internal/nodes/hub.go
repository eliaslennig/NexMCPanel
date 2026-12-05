// Package nodes manages node records and live agent connections.
package nodes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// AgentConn is a live WebSocket connection to a node agent.
type AgentConn struct {
	NodeID    string
	Conn      *websocket.Conn
	Send      chan []byte
	closed    chan struct{}
	closeOnce sync.Once
}

// Hub tracks connected agents and routes messages.
type Hub struct {
	pool       *pgxpool.Pool
	mu         sync.RWMutex
	conns      map[string]*AgentConn // node_id -> conn
	fsWait     map[string]chan *agentprotocol.FSResult
	logSubs    map[string]map[chan agentprotocol.LogLine]struct{}
	statusSubs map[string]map[chan agentprotocol.ServerStatusChange]struct{}
	logHistory map[string][]agentprotocol.LogLine  // bounded ring per server
	serverStat map[string]agentprotocol.ServerStat // latest per-server stats
	nodeHist   map[string][]MetricSample           // rolling node metrics
	serverHist map[string][]ServerSample           // rolling per-server metrics
}

// MetricSample is one node-level metrics point from a heartbeat.
type MetricSample struct {
	TS       int64   `json:"ts"`
	CPU      float64 `json:"cpu_percent"`
	MemUsed  int64   `json:"memory_used_bytes"`
	MemTotal int64   `json:"memory_bytes"`
	DiskUsed int64   `json:"disk_used_bytes"`
}

// ServerSample is one per-server metrics point from a heartbeat.
type ServerSample struct {
	TS      int64   `json:"ts"`
	CPU     float64 `json:"cpu_percent"`
	MemUsed int64   `json:"memory_used_bytes"`
}

func NewHub(pool *pgxpool.Pool) *Hub {
	return &Hub{
		pool:       pool,
		conns:      make(map[string]*AgentConn),
		fsWait:     make(map[string]chan *agentprotocol.FSResult),
		logSubs:    make(map[string]map[chan agentprotocol.LogLine]struct{}),
		statusSubs: make(map[string]map[chan agentprotocol.ServerStatusChange]struct{}),
		logHistory: make(map[string][]agentprotocol.LogLine),
		serverStat: make(map[string]agentprotocol.ServerStat),
		nodeHist:   make(map[string][]MetricSample),
		serverHist: make(map[string][]ServerSample),
	}
}

const logHistorySize = 1000

// RecentLogs returns up to n most recent buffered log lines for a server.
func (h *Hub) RecentLogs(serverID string, n int) []agentprotocol.LogLine {
	h.mu.RLock()
	defer h.mu.RUnlock()
	hist := h.logHistory[serverID]
	if len(hist) == 0 {
		return nil
	}
	if n > 0 && len(hist) > n {
		hist = hist[len(hist)-n:]
	}
	out := make([]agentprotocol.LogLine, len(hist))
	copy(out, hist)
	return out
}

// LatestServerStats returns the most recent resource stats reported for a
// server by its node agent.
func (h *Hub) LatestServerStats(serverID string) (agentprotocol.ServerStat, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	st, ok := h.serverStat[serverID]
	return st, ok
}

const metricsHistorySize = 240 // ~1h at the 15s heartbeat interval

// NodeMetricsHistory returns rolling node metrics samples (oldest first).
func (h *Hub) NodeMetricsHistory(nodeID string) []MetricSample {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := make([]MetricSample, len(h.nodeHist[nodeID]))
	copy(out, h.nodeHist[nodeID])
	return out
}

// ServerMetricsHistory returns rolling per-server metrics samples.
func (h *Hub) ServerMetricsHistory(serverID string) []ServerSample {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := make([]ServerSample, len(h.serverHist[serverID]))
	copy(out, h.serverHist[serverID])
	return out
}

// IsOnline reports whether a node currently has a live agent connection.
func (h *Hub) IsOnline(nodeID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	_, ok := h.conns[nodeID]
	return ok
}

// Conn returns the live connection for a node, or nil.
func (h *Hub) Conn(nodeID string) *AgentConn {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.conns[nodeID]
}

// SendJob dispatches a job to the node's agent.
func (h *Hub) SendJob(nodeID string, job *agentprotocol.Job) error {
	c := h.Conn(nodeID)
	if c == nil {
		return errors.New("node agent is not connected")
	}
	data, err := agentprotocol.Encode(agentprotocol.MsgJob, job.ID, job)
	if err != nil {
		return err
	}
	select {
	case c.Send <- data:
		return nil
	default:
		return errors.New("agent send buffer full")
	}
}

// SendStdin forwards a console command to a running server.
func (h *Hub) SendStdin(nodeID, serverID, line string) error {
	c := h.Conn(nodeID)
	if c == nil {
		return errors.New("node agent is not connected")
	}
	data, err := agentprotocol.Encode(agentprotocol.MsgConsoleInput, "", agentprotocol.Stdin{ServerID: serverID, Line: line})
	if err != nil {
		return err
	}
	select {
	case c.Send <- data:
		return nil
	default:
		return errors.New("agent send buffer full")
	}
}

// FSRequest performs a synchronous file operation with a timeout.
func (h *Hub) FSRequest(ctx context.Context, nodeID string, req *agentprotocol.FSRequest, timeout time.Duration) (*agentprotocol.FSResult, error) {
	c := h.Conn(nodeID)
	if c == nil {
		return nil, errors.New("node agent is not connected")
	}
	ch := make(chan *agentprotocol.FSResult, 1)
	h.mu.Lock()
	h.fsWait[req.ID] = ch
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.fsWait, req.ID)
		h.mu.Unlock()
	}()

	data, err := agentprotocol.Encode(agentprotocol.MsgFSRequest, req.ID, req)
	if err != nil {
		return nil, err
	}
	select {
	case c.Send <- data:
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	select {
	case res := <-ch:
		return res, nil
	case <-time.After(timeout):
		return nil, errors.New("file operation timed out")
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// SubscribeLogs registers a channel that receives console lines for a server.
func (h *Hub) SubscribeLogs(serverID string) (chan agentprotocol.LogLine, func()) {
	ch := make(chan agentprotocol.LogLine, 256)
	h.mu.Lock()
	if h.logSubs[serverID] == nil {
		h.logSubs[serverID] = make(map[chan agentprotocol.LogLine]struct{})
	}
	h.logSubs[serverID][ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		if subs := h.logSubs[serverID]; subs != nil {
			delete(subs, ch)
			if len(subs) == 0 {
				delete(h.logSubs, serverID)
			}
		}
		h.mu.Unlock()
	}
}

// SubscribeStatus registers a channel for container status changes.
func (h *Hub) SubscribeStatus(serverID string) (chan agentprotocol.ServerStatusChange, func()) {
	ch := make(chan agentprotocol.ServerStatusChange, 64)
	h.mu.Lock()
	if h.statusSubs[serverID] == nil {
		h.statusSubs[serverID] = make(map[chan agentprotocol.ServerStatusChange]struct{})
	}
	h.statusSubs[serverID][ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		if subs := h.statusSubs[serverID]; subs != nil {
			delete(subs, ch)
			if len(subs) == 0 {
				delete(h.statusSubs, serverID)
			}
		}
		h.mu.Unlock()
	}
}

func (h *Hub) publishLog(line agentprotocol.LogLine) {
	h.mu.Lock()
	hist := h.logHistory[line.ServerID]
	hist = append(hist, line)
	if len(hist) > logHistorySize {
		hist = hist[len(hist)-logHistorySize:]
	}
	h.logHistory[line.ServerID] = hist
	h.mu.Unlock()

	h.mu.RLock()
	defer h.mu.RUnlock()
	for ch := range h.logSubs[line.ServerID] {
		select {
		case ch <- line:
		default: // slow consumer: drop rather than block the agent reader
		}
	}
}

func (h *Hub) publishStatus(st agentprotocol.ServerStatusChange) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for ch := range h.statusSubs[st.ServerID] {
		select {
		case ch <- st:
		default:
		}
	}
}

func (h *Hub) resolveFS(id string, res *agentprotocol.FSResult) {
	h.mu.Lock()
	ch, ok := h.fsWait[id]
	if ok {
		delete(h.fsWait, id)
	}
	h.mu.Unlock()
	if ok {
		select {
		case ch <- res:
		default:
		}
	}
}

// register attaches a connection for nodeID.
func (h *Hub) register(nodeID string, c *AgentConn) {
	h.mu.Lock()
	if old := h.conns[nodeID]; old != nil {
		old.close()
	}
	h.conns[nodeID] = c
	h.mu.Unlock()
}

func (h *Hub) unregister(nodeID string, c *AgentConn) {
	h.mu.Lock()
	if h.conns[nodeID] == c {
		delete(h.conns, nodeID)
	}
	h.mu.Unlock()
}

func (c *AgentConn) close() {
	c.closeOnce.Do(func() {
		close(c.closed)
		_ = c.Conn.Close(websocket.StatusNormalClosure, "replaced")
	})
}

// ServeAgent handles the agent WebSocket lifecycle: authentication happens in
// the caller (HTTP handler) before upgrade; here we register, pump messages,
// and process agent->api frames until disconnect.
func (h *Hub) ServeAgent(ctx context.Context, nodeID string, conn *websocket.Conn, onHello func(*agentprotocol.Hello)) {
	// FS write ops carry whole files as base64; plugins/mods can be tens of MB.
	conn.SetReadLimit(512 << 20)
	ac := &AgentConn{NodeID: nodeID, Conn: conn, Send: make(chan []byte, 256), closed: make(chan struct{})}
	h.register(nodeID, ac)
	defer func() {
		h.unregister(nodeID, ac)
		ac.close()
		_, _ = h.pool.Exec(context.Background(),
			`UPDATE nodes SET status='offline', updated_at=now() WHERE id=$1`, nodeID)
	}()

	// Mark online
	_, _ = h.pool.Exec(ctx, `UPDATE nodes SET status='online', last_seen_at=now(), updated_at=now() WHERE id=$1`, nodeID)

	// Writer goroutine
	go func() {
		for {
			select {
			case <-ac.closed:
				return
			case data := <-ac.Send:
				wctx, cancel := context.WithTimeout(ctx, 10*time.Second)
				err := conn.Write(wctx, websocket.MessageText, data)
				cancel()
				if err != nil {
					ac.close()
					return
				}
			}
		}
	}()

	// Reader loop
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		h.handleFrame(nodeID, data, onHello)
	}
}

func (h *Hub) handleFrame(nodeID string, data []byte, onHello func(*agentprotocol.Hello)) {
	var env agentprotocol.Envelope
	if err := json.Unmarshal(data, &env); err != nil {
		return
	}
	switch env.Type {
	case agentprotocol.MsgHello:
		var hello agentprotocol.Hello
		if err := json.Unmarshal(env.Payload, &hello); err != nil {
			return
		}
		slog.Info("agent hello", "node", nodeID, "version", hello.AgentVer, "os", hello.OS, "arch", hello.Arch)
		_, _ = h.pool.Exec(context.Background(),
			`UPDATE nodes SET agent_version=$2, os=$3, arch=$4, cpu_cores=$5,
			 memory_bytes=$6, disk_bytes=$7, disk_used_bytes=$8, status='online',
			 last_seen_at=now(), enrolled_at=COALESCE(enrolled_at, now()), updated_at=now()
			 WHERE id=$1`,
			nodeID, hello.AgentVer, hello.OS, hello.Arch, hello.CPUCores,
			hello.MemoryBytes, hello.DiskBytes, hello.DiskUsed)
		if onHello != nil {
			onHello(&hello)
		}
	case agentprotocol.MsgHeartbeat:
		var hb agentprotocol.Heartbeat
		if err := json.Unmarshal(env.Payload, &hb); err != nil {
			return
		}
		_ = h.applyHeartbeat(nodeID, &hb)
	case agentprotocol.MsgJobResult:
		var res agentprotocol.JobResult
		if err := json.Unmarshal(env.Payload, &res); err != nil {
			return
		}
		h.onJobResult(&res)
	case agentprotocol.MsgJobProgress:
		var p agentprotocol.JobProgress
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		_, _ = h.pool.Exec(context.Background(),
			`UPDATE jobs SET progress=$2 WHERE id=$1`, p.JobID, p.Progress)
	case agentprotocol.MsgLogLine:
		var l agentprotocol.LogLine
		if err := json.Unmarshal(env.Payload, &l); err != nil {
			return
		}
		h.publishLog(l)
	case agentprotocol.MsgServerStatus:
		var st agentprotocol.ServerStatusChange
		if err := json.Unmarshal(env.Payload, &st); err != nil {
			return
		}
		h.publishStatus(st)
		h.applyServerStatus(&st)
	case agentprotocol.MsgFSResult:
		var res agentprotocol.FSResult
		if err := json.Unmarshal(env.Payload, &res); err != nil {
			return
		}
		h.resolveFS(res.ID, &res)
	case agentprotocol.MsgPong:
		// keepalive acknowledged; nothing to do
	default:
		slog.Warn("unknown agent message type", "type", env.Type, "node", nodeID)
	}
}

func (h *Hub) applyHeartbeat(nodeID string, hb *agentprotocol.Heartbeat) error {
	now := time.Now().Unix()
	h.mu.Lock()
	h.nodeHist[nodeID] = append(h.nodeHist[nodeID], MetricSample{
		TS: now, CPU: hb.CPUPercent, MemUsed: hb.MemoryUsed,
		MemTotal: hb.MemoryBytes, DiskUsed: hb.DiskUsed,
	})
	if len(h.nodeHist[nodeID]) > metricsHistorySize {
		h.nodeHist[nodeID] = h.nodeHist[nodeID][len(h.nodeHist[nodeID])-metricsHistorySize:]
	}
	for _, st := range hb.Servers {
		h.serverStat[st.ServerID] = st
		h.serverHist[st.ServerID] = append(h.serverHist[st.ServerID], ServerSample{
			TS: now, CPU: st.CPUPercent, MemUsed: st.MemoryUsed,
		})
		if len(h.serverHist[st.ServerID]) > metricsHistorySize {
			h.serverHist[st.ServerID] = h.serverHist[st.ServerID][len(h.serverHist[st.ServerID])-metricsHistorySize:]
		}
	}
	h.mu.Unlock()
	_, err := h.pool.Exec(context.Background(),
		`UPDATE nodes SET memory_bytes = GREATEST(COALESCE(memory_bytes,0), $2),
		 disk_bytes = GREATEST(COALESCE(disk_bytes,0), $3),
		 disk_used_bytes = $4, updated_at=now() WHERE id=$1`,
		nodeID, hb.MemoryBytes, hb.DiskBytes, hb.DiskUsed)
	return err
}

// JobResultHandler is invoked for each terminal job result. The API layer
// wires this to update job rows, server state, and backup records.
var JobResultHandler func(res *agentprotocol.JobResult)

func (h *Hub) onJobResult(res *agentprotocol.JobResult) {
	if JobResultHandler != nil {
		JobResultHandler(res)
	}
}

// StatusHandler is invoked for each server status change.
var StatusHandler func(st *agentprotocol.ServerStatusChange)

func (h *Hub) applyServerStatus(st *agentprotocol.ServerStatusChange) {
	if StatusHandler != nil {
		StatusHandler(st)
	}
	// A fresh boot wipes the console history so reconnecting clients see a
	// clean log instead of the previous run's output.
	if st.Status == "installing" || st.Status == "starting" {
		h.mu.Lock()
		delete(h.logHistory, st.ServerID)
		delete(h.serverStat, st.ServerID)
		h.mu.Unlock()
	}
	// Map agent-reported states onto the servers.status CHECK constraint.
	dbStatus := st.Status
	switch st.Status {
	case "installing", "starting", "running", "stopping", "stopped", "crashed", "error":
	default:
		dbStatus = "error"
	}
	_, _ = h.pool.Exec(context.Background(),
		`UPDATE servers SET status=$2, container_id=COALESCE(NULLIF($3,''), container_id),
		 updated_at=now(),
		 started_at = CASE WHEN $2='running' AND started_at IS NULL THEN now() ELSE started_at END,
		 stopped_at = CASE WHEN $2 IN ('stopped','crashed','error') THEN now() ELSE stopped_at END
		 WHERE id=$1`,
		st.ServerID, dbStatus, st.ContainerID)
}

// NodeTokenOK validates a node enrollment token (constant-time via hash lookup).
func NodeTokenOK(ctx context.Context, pool *pgxpool.Pool, nodeID, token string) (bool, error) {
	var hash string
	err := pool.QueryRow(ctx,
		`SELECT token_hash FROM nodes WHERE id=$1`, nodeID).Scan(&hash)
	if err != nil {
		return false, fmt.Errorf("node lookup: %w", err)
	}
	return hash == auth.TokenHash(token), nil
}
