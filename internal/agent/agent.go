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
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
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
	DockerBin  string // optional docker binary override
	Runtime    string // "" or "docker" = docker CLI; "nex" = own runtime (requires root + runc)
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

// New constructs an Agent.
func New(cfg Config) *Agent {
	var drv nextruntime.Driver
	if cfg.Runtime == "nex" {
		root := cfg.RuntimeDir
		if root == "" {
			root = filepath.Join(cfg.DataDir, "runtime")
		}
		drv = ownruntime.New(root, "", "")
	} else {
		drv = nextruntime.NewDocker(cfg.DockerBin)
	}
	return &Agent{
		cfg:       cfg,
		driver:    drv,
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
	// Snapshot under lock, then do docker inspects and disk walks unlocked —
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
					// docker reports CPU as % of a single core; normalize to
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
// The nex-server-id label identifies the server; containers created before
// that label existed fall back to matching the nex-<id12> name prefix against
// on-disk server directories.
func (a *Agent) adoptContainers(ctx context.Context) {
	if a.cfg.Runtime == "nex" {
		a.adoptNexContainers(ctx)
		return
	}
	a.adoptDockerContainers(ctx)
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

func (a *Agent) adoptDockerContainers(ctx context.Context) {
	bin := a.cfg.DockerBin
	if bin == "" {
		bin = "docker"
	}
	out, err := exec.CommandContext(ctx, bin, "ps", "-aq", "--filter", "label=managed-by=nex").Output()
	if err != nil {
		return // docker unavailable; nothing to adopt
	}
	var ids []string
	for _, id := range strings.Fields(string(out)) {
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return
	}

	// Map container-name prefix (nex-<first 12 of uuid>) -> server id for
	// containers that predate the nex-server-id label.
	prefixToID := map[string]string{}
	if ents, err := os.ReadDir(a.dataPath("servers", "servers")); err == nil {
		for _, e := range ents {
			if e.IsDir() && len(e.Name()) == 36 {
				prefixToID["nex-"+strings.ReplaceAll(e.Name()[:12], "-", "")] = e.Name()
			}
		}
	}

	for _, id := range ids {
		info, err := exec.CommandContext(ctx, bin, "inspect", "--format",
			`{{.Name}}|{{index .Config.Labels "nex-server-id"}}|{{.Id}}|{{.State.Status}}`, id).Output()
		if err != nil {
			continue
		}
		parts := strings.SplitN(strings.TrimSpace(string(info)), "|", 4)
		if len(parts) != 4 {
			continue
		}
		name := strings.TrimPrefix(parts[0], "/")
		serverID := parts[1]
		if serverID == "" {
			serverID = prefixToID[name]
		}
		if serverID == "" {
			continue
		}
		a.putRuntime(serverID, &serverRuntime{
			Spec:      &agentprotocol.ServerSpec{ID: serverID},
			Container: parts[2],
		})
		if parts[3] == "running" {
			a.startLogStream(serverID, parts[2])
		}
		slog.Info("adopted container", "server", serverID, "container", name, "status", parts[3])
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
