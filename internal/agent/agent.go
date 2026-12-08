// Package agent implements the NEX node agent: it dials the control plane,
// executes authorized jobs through the OCI runtime driver, streams console
// output, and serves file operations confined to each server's directory.
package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"
	ownruntime "github.com/eliaslennig/NexMCPanel/internal/nexruntime"
	nextruntime "github.com/eliaslennig/NexMCPanel/internal/runtime"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// Config configures the agent process.
type Config struct {
	APIURL     string // e.g. wss://panel.example.com or ws://localhost:8080
	NodeID     string
	Token      string
	DataDir    string // root for server data, backups, staging
	RuntimeDir string // nexruntime state root (default <DataDir>/runtime)
	Games      []string
}

// Agent is a running node agent.
type Agent struct {
	cfg     Config
	driver  nextruntime.Driver
	sampler *sampler

	mu        sync.Mutex
	conn      *websocket.Conn
	send      chan []byte
	servers   map[string]*serverRuntime // serverID -> runtime state
	stdinByID map[string]chan string    // serverID -> stdin writer owner
}

type serverRuntime struct {
	Spec      *agentprotocol.ServerSpec
	Container string
	logCancel context.CancelFunc

	diskUsedBytes int64
	diskSampledAt time.Time
}

// New constructs an Agent backed by the nex runtime (NexMCPanel's own
// container runtime — no Docker required).
func New(cfg Config) *Agent {
	root := cfg.RuntimeDir
	if root == "" {
		root = filepath.Join(cfg.DataDir, "runtime")
	}
	return &Agent{
		cfg:       cfg,
		driver:    ownruntime.New(root, "", ""),
		sampler:   newSampler(),
		servers:   make(map[string]*serverRuntime),
		stdinByID: make(map[string]chan string),
	}
}

// Run connects to the control plane and serves until shutdown.
func (a *Agent) Run(ctx context.Context) error {
	if err := os.MkdirAll(a.cfg.DataDir, 0o750); err != nil {
		return err
	}
	if err := os.MkdirAll(a.dataPath("servers"), 0o750); err != nil {
		return err
	}
	if err := os.MkdirAll(a.dataPath("backups"), 0o750); err != nil {
		return err
	}
	go a.migrateServerOwnership()
	preflightDeps()
	ownruntime.EnsureIPForward()
	a.adoptContainers(ctx)

	backoff := time.Second
	for {
		err := a.session(ctx)
		if ctx.Err() != nil {
			return nil
		}
		slog.Warn("control plane connection lost", "err", err, "retry_in", backoff)
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(backoff):
		}
		if backoff < 30*time.Second {
			backoff *= 2
		}
	}
}

// session maintains one WebSocket connection lifetime.
func (a *Agent) session(ctx context.Context) error {
	headers := http.Header{}
	headers.Set("Authorization", "Bearer "+a.cfg.Token)
	headers.Set("X-Nex-Node", a.cfg.NodeID)

	conn, _, err := websocket.Dial(ctx, a.cfg.APIURL, &websocket.DialOptions{
		HTTPHeader: headers,
	})
	if err != nil {
		return fmt.Errorf("dial: %w", err)
	}
	defer conn.CloseNow()
	// The control plane sends file writes (plugin/mod installs) as single
	// base64 frames; the 32KiB default would kill the connection.
	conn.SetReadLimit(512 << 20)

	a.mu.Lock()
	a.conn = conn
	a.send = make(chan []byte, 256)
	a.mu.Unlock()

	// Writer goroutine
	writerCtx, cancelWriter := context.WithCancel(ctx)
	defer cancelWriter()
	go func() {
		for {
			select {
			case <-writerCtx.Done():
				return
			case data := <-a.send:
				wctx, cancel := context.WithTimeout(writerCtx, 10*time.Second)
				err := conn.Write(wctx, websocket.MessageText, data)
				cancel()
				if err != nil {
					return
				}
			}
		}
	}()

	// Send hello
	host, _ := os.Hostname()
	m := a.sampler.Sample(a.dataPath("servers"))
	hello := agentprotocol.Hello{
		NodeID: a.cfg.NodeID, AgentVer: Version, OS: runtime.GOOS, Arch: runtime.GOARCH,
		Hostname: host, CPUCores: runtime.NumCPU(),
		MemoryBytes: m.MemoryBytes, DiskBytes: m.DiskBytes, DiskUsed: m.DiskUsed,
		Games: a.cfg.Games,
	}
	if err := a.sendMsg(agentprotocol.MsgHello, "", hello); err != nil {
		return err
	}

	// Heartbeat ticker
	hbCtx, cancelHB := context.WithCancel(ctx)
	defer cancelHB()
	go a.heartbeatLoop(hbCtx)

	// Read loop
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return err
		}
		a.handleMessage(ctx, data)
	}
}

func (a *Agent) sendMsg(msgType, id string, payload any) error {
	data, err := agentprotocol.Encode(msgType, id, payload)
	if err != nil {
		return err
	}
	a.mu.Lock()
	ch := a.send
	a.mu.Unlock()
	if ch == nil {
		return fmt.Errorf("not connected")
	}
	select {
	case ch <- data:
		return nil
	default:
		return fmt.Errorf("send buffer full")
	}
}

func (a *Agent) handleMessage(ctx context.Context, data []byte) {
	var env agentprotocol.Envelope
	if err := json.Unmarshal(data, &env); err != nil {
		return
	}
	switch env.Type {
	case agentprotocol.MsgJob:
		var job agentprotocol.Job
		if err := json.Unmarshal(env.Payload, &job); err != nil {
			return
		}
		go a.executeJob(ctx, &job)
	case agentprotocol.MsgFSRequest:
		var req agentprotocol.FSRequest
		if err := json.Unmarshal(env.Payload, &req); err != nil {
			return
		}
		go a.handleFSRequest(ctx, &req)
	case agentprotocol.MsgConsoleInput:
		var in agentprotocol.Stdin
		if err := json.Unmarshal(env.Payload, &in); err != nil {
			return
		}
		a.writeStdin(in.ServerID, in.Line)
	case agentprotocol.MsgPing:
		_ = a.sendMsg(agentprotocol.MsgPong, env.ID, agentprotocol.Pong{TS: time.Now().Unix()})
	}
}

func (a *Agent) heartbeatLoop(ctx context.Context) {
	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		m := a.sampler.Sample(a.dataPath("servers"))
		stats := a.collectServerStats()
		hb := agentprotocol.Heartbeat{
			CPUPercent: m.CPUPercent, MemoryBytes: m.MemoryBytes, MemoryUsed: m.MemoryUsed,
			DiskBytes: m.DiskBytes, DiskUsed: m.DiskUsed, LoadAvg1: m.LoadAvg1,
			Servers: stats,
		}
		if err := a.sendMsg(agentprotocol.MsgHeartbeat, "", hb); err != nil {
			return
		}
	}
}

func (a *Agent) collectServerStats() []agentprotocol.ServerStat {
	// Snapshot under lock, then do runtime inspects and disk walks unlocked —
	// holding a.mu across those would stall message handling.
	a.mu.Lock()
	type entry struct {
		id string
		rt *serverRuntime
	}
	snapshot := make([]entry, 0, len(a.servers))
	for id, rt := range a.servers {
		snapshot = append(snapshot, entry{id, rt})
	}
	a.mu.Unlock()

	out := make([]agentprotocol.ServerStat, 0, len(snapshot))
	for _, e := range snapshot {
		id, rt := e.id, e.rt
		st := agentprotocol.ServerStat{ServerID: id, ContainerID: rt.Container, Status: "unknown"}
		if h, err := a.driver.Inspect(context.Background(), rt.Container); err == nil {
			st.Status = h.Status
			if h.Status == "running" {
				if cs, err := a.driver.Stats(context.Background(), rt.Container); err == nil {
					// CPU is % of a single core; normalize to
					// % of the whole node so it matches node metrics.
					st.CPUPercent = cs.CPUPercent / float64(runtime.NumCPU())
					st.MemoryUsed = cs.MemoryUsed
					st.MemoryBytes = cs.MemoryLimit
				}
			}
		}
		// Disk usage is sampled at most once a minute per server; walking a
		// large world directory every heartbeat would be wasteful.
		if time.Since(rt.diskSampledAt) > time.Minute {
			dir := ""
			if rt.Spec != nil {
				dir = rt.Spec.Dir
			}
			if dir == "" {
				dir, _ = nextruntime.EnsureServerDir(a.dataPath("servers"), id)
			}
			if dir != "" {
				rt.diskUsedBytes = dirSize(dir)
				rt.diskSampledAt = time.Now()
			}
		}
		st.DiskUsedBytes = rt.diskUsedBytes
		out = append(out, st)
	}
	return out
}

func (a *Agent) dataPath(elem ...string) string {
	p := a.cfg.DataDir
	for _, e := range elem {
		p += string(os.PathSeparator) + e
	}
	return p
}

// serverDir returns the host directory for a server spec.
func (a *Agent) serverDir(spec *agentprotocol.ServerSpec) (string, error) {
	if spec.Dir != "" {
		return spec.Dir, nil
	}
	return nextruntime.EnsureServerDir(a.dataPath("servers"), spec.ID)
}

// dirSize sums regular-file sizes under dir (symlinks are not followed).
func dirSize(dir string) int64 {
	var total int64
	_ = filepath.WalkDir(dir, func(_ string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if info, err := d.Info(); err == nil {
			total += info.Size()
		}
		return nil
	})
	return total
}

// adoptContainers re-registers containers this agent manages that survived a
// restart: per-server stats and console log streams only work for servers in
// the runtime registry, which is otherwise populated solely by job execution.
func (a *Agent) adoptContainers(ctx context.Context) {
	a.adoptNexContainers(ctx)
}

// adoptNexContainers re-registers nexruntime containers from on-disk state.
func (a *Agent) adoptNexContainers(ctx context.Context) {
	if drv, ok := a.driver.(interface {
		ListAdopted(context.Context) ([]ownruntime.Adopted, error)
	}); ok {
		list, err := drv.ListAdopted(ctx)
		if err != nil {
			return
		}
		for _, c := range list {
			if c.ServerID == "" {
				continue
			}
			a.putRuntime(c.ServerID, &serverRuntime{
				Spec:      &agentprotocol.ServerSpec{ID: c.ServerID},
				Container: c.Name,
			})
			if c.Status == "running" {
				a.startLogStream(c.ServerID, c.Name)
			}
			slog.Info("adopted nexruntime container", "server", c.ServerID, "container", c.Name, "status", c.Status)
		}
	}
}

// GracefulShutdown stops log streams and closes connections.
func (a *Agent) GracefulShutdown() {
	a.mu.Lock()
	for _, rt := range a.servers {
		if rt.logCancel != nil {
			rt.logCancel()
		}
	}
	a.mu.Unlock()
}

// WaitForSignals blocks until SIGINT/SIGTERM (used by cmd/nex-agent).
func WaitForSignals() <-chan os.Signal {
	ch := make(chan os.Signal, 1)
	signal.Notify(ch, syscall.SIGINT, syscall.SIGTERM)
	return ch
}
