// Package runtime manages game server containers on a node.
//
// The primary driver shells out to the Docker CLI, which keeps the agent
// free of heavy SDK dependencies while still using the real OCI runtime.
// The Docker socket is never exposed to end users; only the agent (running as
// a dedicated unprivileged service account in the docker group) invokes it.
package runtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Spec describes a container to run.
type Spec struct {
	Name        string // container name, e.g. nex-<serverid8>
	Image       string // OCI image
	WorkDir     string // mount point inside container
	HostDir     string // host directory bind-mounted to WorkDir
	Env         map[string]string
	MemoryMB    int
	MemoryMinMB int         // reservation (--memory-reservation); 0 = unset
	CPUPercent  int         // docker --cpus is cores; we store percent -> convert
	Ports       map[int]int // hostPort -> containerPort (TCP)
	UDPPorts    []int       // host==container UDP ports to publish
	Command     string      // shell command run inside container
	User        string      // uid:gid inside container; empty = image default
	ServerID    string      // nex server UUID; stored as a container label
	StopTimeout time.Duration
}

// Handle is a running (or known) container.
type Handle struct {
	Name        string
	ContainerID string
	Status      string // created|running|exited|dead
	ExitCode    int
}

// Driver is the container runtime abstraction.
type Driver interface {
	// Create provisions the container (does not start it).
	Create(ctx context.Context, spec *Spec) (*Handle, error)
	Start(ctx context.Context, name string) error
	Stop(ctx context.Context, name string, timeout time.Duration) error
	Kill(ctx context.Context, name string) error
	Remove(ctx context.Context, name string) error
	Inspect(ctx context.Context, name string) (*Handle, error)
	// Logs streams container output until ctx is cancelled or the container exits.
	Logs(ctx context.Context, name string, stdout, stderr io.Writer) error
	// Stdin opens a pipe to the container's stdin. The returned writer must be
	// closed by the caller when finished; implementations may return a no-op
	// closer if unsupported.
	Stdin(ctx context.Context, name string) (io.WriteCloser, error)
	// Stats returns a point-in-time CPU/memory reading for a running
	// container. It should only be called for running containers.
	Stats(ctx context.Context, name string) (*ContainerStats, error)
}

// ContainerStats is a point-in-time resource reading for one container.
type ContainerStats struct {
	CPUPercent  float64 // percent of one core (docker's CPUPerc)
	MemoryUsed  int64   // bytes currently used
	MemoryLimit int64   // bytes the container may use
}

// dockerDriver implements Driver via the docker CLI.
type dockerDriver struct {
	bin string
	mu  sync.Mutex // serializes docker CLI calls that mutate state
}

// NewDocker returns a Driver backed by the docker CLI found on PATH (or the
// path given by override, e.g. "" for default lookup).
func NewDocker(override string) Driver {
	bin := override
	if bin == "" {
		bin = "docker"
	}
	return &dockerDriver{bin: bin}
}

func (d *dockerDriver) run(ctx context.Context, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, d.bin, args...)
	var stdout, stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if err != nil {
		return "", fmt.Errorf("docker %s: %w: %s", args[0], err, strings.TrimSpace(stderr.String()))
	}
	return strings.TrimSpace(stdout.String()), nil
}

func (d *dockerDriver) Create(ctx context.Context, spec *Spec) (*Handle, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	// Remove stale container with same name (idempotent create).
	_, _ = d.run(ctx, "rm", "-f", spec.Name)

	args := []string{"create", "--name", spec.Name,
		"--label", "managed-by=nex",
		"--label", "nex-server-id=" + spec.ServerID,
		"--label", "nex-ports=" + portsLabel(spec.Ports),
		"--restart", "unless-stopped",
		// -i keeps stdin open so console commands via `docker attach` reach
		// the server process; without it stdin is /dev/null and commands
		// silently disappear.
		"-i",
		"--memory", fmt.Sprintf("%dm", spec.MemoryMB),
	}
	if spec.MemoryMinMB > 0 {
		args = append(args, "--memory-reservation", fmt.Sprintf("%dm", spec.MemoryMinMB))
	}
	user := spec.User
	if user == "" {
		user = "1000:1000"
	}
	args = append(args,
		"--cpus", fmt.Sprintf("%.2f", float64(spec.CPUPercent)/100.0),
		"--user", user,
		"--cap-drop", "ALL",
		"--security-opt", "no-new-privileges",
		"--workdir", spec.WorkDir,
		"-v", spec.HostDir+":"+spec.WorkDir,
	)
	for hp, cp := range spec.Ports {
		args = append(args, "-p", fmt.Sprintf("%d:%d", hp, cp))
	}
	for _, p := range spec.UDPPorts {
		args = append(args, "-p", fmt.Sprintf("%d:%d/udp", p, p))
	}
	keys := make([]string, 0, len(spec.Env))
	for k := range spec.Env {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		args = append(args, "-e", k+"="+spec.Env[k])
	}
	// Run the image's default entrypoint unless a startup command is set.
	args = append(args, spec.Image)
	if spec.Command != "" {
		args = append(args, "sh", "-c", spec.Command)
	}

	out, err := d.run(ctx, args...)
	if err != nil {
		return nil, err
	}
	return &Handle{Name: spec.Name, ContainerID: out, Status: "created"}, nil
}

func (d *dockerDriver) Start(ctx context.Context, name string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, err := d.run(ctx, "start", name)
	return err
}

func (d *dockerDriver) Stop(ctx context.Context, name string, timeout time.Duration) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	secs := int(timeout.Seconds())
	if secs < 1 {
		secs = 30
	}
	_, err := d.run(ctx, "stop", "-t", strconv.Itoa(secs), name)
	return err
}

func (d *dockerDriver) Kill(ctx context.Context, name string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, err := d.run(ctx, "kill", name)
	return err
}

func (d *dockerDriver) Remove(ctx context.Context, name string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, err := d.run(ctx, "rm", "-f", name)
	return err
}

func (d *dockerDriver) Inspect(ctx context.Context, name string) (*Handle, error) {
	out, err := d.run(ctx, "inspect", "-f",
		`{{.Name}}|{{.State.Status}}|{{.State.ExitCode}}|{{.Id}}`, name)
	if err != nil {
		return nil, err
	}
	parts := strings.SplitN(out, "|", 4)
	if len(parts) != 4 {
		return nil, errors.New("unexpected docker inspect output")
	}
	code, _ := strconv.Atoi(parts[2])
	return &Handle{
		Name:        strings.TrimPrefix(parts[0], "/"),
		Status:      parts[1],
		ExitCode:    code,
		ContainerID: parts[3],
	}, nil
}

func (d *dockerDriver) Logs(ctx context.Context, name string, stdout, stderr io.Writer) error {
	cmd := exec.CommandContext(ctx, d.bin, "logs", "-f", "--tail", "0", name)
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	return cmd.Run()
}

func (d *dockerDriver) Stats(ctx context.Context, name string) (*ContainerStats, error) {
	out, err := d.run(ctx, "stats", "--no-stream", "--format", "{{json .}}", name)
	if err != nil {
		return nil, err
	}
	var raw struct {
		CPUPerc  string `json:"CPUPerc"`
		MemUsage string `json:"MemUsage"`
	}
	if err := json.Unmarshal([]byte(out), &raw); err != nil {
		return nil, fmt.Errorf("docker stats: %w", err)
	}
	st := &ContainerStats{}
	st.CPUPercent, _ = strconv.ParseFloat(strings.TrimSuffix(strings.TrimSpace(raw.CPUPerc), "%"), 64)
	parts := strings.SplitN(raw.MemUsage, "/", 2)
	if len(parts) == 2 {
		st.MemoryUsed = parseDockerSize(parts[0])
		st.MemoryLimit = parseDockerSize(parts[1])
	}
	return st, nil
}

// parseDockerSize parses docker's human-readable sizes ("512B", "912KiB",
// "120.4MiB", "3.8GiB") into bytes.
func parseDockerSize(s string) int64 {
	s = strings.TrimSpace(s)
	i := 0
	for i < len(s) && (s[i] >= '0' && s[i] <= '9' || s[i] == '.') {
		i++
	}
	if i == 0 {
		return 0
	}
	f, err := strconv.ParseFloat(s[:i], 64)
	if err != nil {
		return 0
	}
	var mult float64 = 1
	switch u := s[i:]; {
	case strings.HasPrefix(u, "KiB"):
		mult = 1 << 10
	case strings.HasPrefix(u, "MiB"):
		mult = 1 << 20
	case strings.HasPrefix(u, "GiB"):
		mult = 1 << 30
	case strings.HasPrefix(u, "TiB"):
		mult = 1 << 40
	case strings.HasPrefix(u, "PiB"):
		mult = 1 << 50
	case strings.HasPrefix(u, "EiB"):
		mult = 1 << 60
	case strings.HasPrefix(u, "kB"), strings.HasPrefix(u, "KB"):
		mult = 1e3
	case strings.HasPrefix(u, "MB"):
		mult = 1e6
	case strings.HasPrefix(u, "GB"):
		mult = 1e9
	case strings.HasPrefix(u, "TB"):
		mult = 1e12
	}
	return int64(f * mult)
}

func (d *dockerDriver) Stdin(ctx context.Context, name string) (io.WriteCloser, error) {
	// `docker attach` without -i won't forward stdin; use a long-lived attach
	// with stdin open. We keep one attach process per container managed by the
	// agent's console manager (see agent/console.go).
	return newAttachStdin(ctx, d.bin, name)
}

func portsLabel(ports map[int]int) string {
	if len(ports) == 0 {
		return ""
	}
	pairs := make([]string, 0, len(ports))
	for hp, cp := range ports {
		pairs = append(pairs, fmt.Sprintf("%d:%d", hp, cp))
	}
	sort.Strings(pairs)
	return strings.Join(pairs, ",")
}

// ContainerName derives the docker container name for a server.
func ContainerName(serverID string) string {
	id := strings.ReplaceAll(serverID, "-", "")
	if len(id) > 12 {
		id = id[:12]
	}
	return "nex-" + id
}

// attachStdin wraps `docker attach` for console input.
type attachStdin struct {
	cmd   *exec.Cmd
	stdin io.WriteCloser
	done  chan struct{}
	once  sync.Once
}

func newAttachStdin(ctx context.Context, bin, name string) (io.WriteCloser, error) {
	cmd := exec.CommandContext(ctx, bin, "attach", name)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	a := &attachStdin{cmd: cmd, stdin: stdin, done: make(chan struct{})}
	go func() {
		_ = cmd.Wait()
		close(a.done)
	}()
	return a, nil
}

func (a *attachStdin) Write(p []byte) (int, error) { return a.stdin.Write(p) }
func (a *attachStdin) Close() error {
	a.once.Do(func() {
		_ = a.stdin.Close()
		select {
		case <-a.done:
		case <-time.After(2 * time.Second):
			_ = a.cmd.Process.Kill()
		}
	})
	return nil
}

// EnsureServerDir creates the host directory for a server's data.
func EnsureServerDir(root, serverID string) (string, error) {
	// Guard against path traversal: serverID must be a UUID.
	if !isUUIDish(serverID) {
		return "", errors.New("invalid server id")
	}
	dir := filepath.Join(root, "servers", serverID)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return "", err
	}
	return dir, nil
}

func isUUIDish(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
				return false
			}
		}
	}
	return true
}

// ParseImageEnv validates an image reference (no shell metacharacters).
func ParseImageEnv(image string) (string, error) {
	image = strings.TrimSpace(image)
	if image == "" || strings.ContainsAny(image, " \t\n\"'") {
		return "", errors.New("invalid image reference")
	}
	return image, nil
}
