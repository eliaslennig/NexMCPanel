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
	"runtime"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"
	nextruntime "github.com/eliaslennig/NexMCPanel/internal/runtime"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// Config configures the agent process.
type Config struct {
	APIURL    string // e.g. wss://panel.example.com or ws://localhost:8080
	NodeID    string
	Token     string
	DataDir   string // root for server data, backups, staging
	DockerBin string // optional docker binary override
	Games     []string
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
}

// New constructs an Agent.
func New(cfg Config) *Agent {
	return &Agent{
		cfg:       cfg,
		driver:    nextruntime.NewDocker(cfg.DockerBin),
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
	t := time.NewTicker(15 * time.Second)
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
	a.mu.Lock()
	defer a.mu.Unlock()
	out := make([]agentprotocol.ServerStat, 0, len(a.servers))
	for id, rt := range a.servers {
		st := agentprotocol.ServerStat{ServerID: id, ContainerID: rt.Container, Status: "unknown"}
		if h, err := a.driver.Inspect(context.Background(), rt.Container); err == nil {
			st.Status = h.Status
		}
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
