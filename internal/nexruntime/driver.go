package nexruntime

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/runtime"
)

// DriverImpl implements runtime.Driver on top of runc + our own image
// store, overlayfs rootfs assembly and per-container shim supervision.
type DriverImpl struct {
	root   string // runtime root, e.g. /var/lib/nex/runtime
	runc   string
	shim   string
	images *imageStore

	mu      sync.Mutex
	stdinW  map[string]*os.File // container name -> open fifo writer
	cpuLast map[string]cpuSample
}

type cpuSample struct {
	usageUSec int64
	at        time.Time
}

// Adopted describes a container found on disk (for agent re-adoption).
type Adopted struct {
	Name     string
	ServerID string
	Status   string
}

// New returns a Driver backed by the nex runtime rooted at root
// (e.g. /var/lib/nex/runtime). runcBin/shimBin override binary lookup.
func New(root, runcBin, shimBin string) *DriverImpl {
	if runcBin == "" {
		runcBin = envOr("NEX_RUNC", "runc")
	}
	if shimBin == "" {
		shimBin = findShim()
	}
	d := &DriverImpl{
		root:    root,
		runc:    runcBin,
		shim:    shimBin,
		images:  newImageStore(root),
		stdinW:  map[string]*os.File{},
		cpuLast: map[string]cpuSample{},
	}
	return d
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// findShim locates the nex-shim binary next to the running executable,
// falling back to PATH lookup.
func findShim() string {
	if exe, err := os.Executable(); err == nil {
		cand := filepath.Join(filepath.Dir(exe), "nex-shim")
		if _, err := os.Stat(cand); err == nil {
			return cand
		}
	}
	return "nex-shim"
}

// ListAdopted returns all containers with state on disk (for agent startup
// re-adoption after an agent restart).
func (d *DriverImpl) ListAdopted(ctx context.Context) ([]Adopted, error) {
	base := filepath.Join(d.root, "containers")
	ents, err := os.ReadDir(base)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var out []Adopted
	for _, e := range ents {
		if !e.IsDir() {
			continue
		}
		st, err := d.readState(e.Name())
		if err != nil {
			continue
		}
		out = append(out, Adopted{Name: e.Name(), ServerID: st.ServerID, Status: st.Status})
	}
	return out, nil
}

func (d *DriverImpl) runcCmd(ctx context.Context, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, d.runc, args...)
	var so, se strings.Builder
	cmd.Stdout = &so
	cmd.Stderr = &se
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("runc %s: %w: %s", args[0], err, strings.TrimSpace(se.String()))
	}
	return strings.TrimSpace(so.String()), nil
}

// Create pulls the image (if needed), assembles the overlay rootfs and
// writes the OCI bundle + state. Does not start the container.
func (d *DriverImpl) Create(ctx context.Context, spec *runtime.Spec) (*runtime.Handle, error) {
	cdir := d.bundleDir(spec.Name)

	// Idempotent: drop any previous container with this name.
	_ = d.Remove(ctx, spec.Name)

	// Pull/resolve image.
	img, err := d.images.ensure(ctx, spec.Image, func(msg string) {
		// Progress is best-effort; the job layer reports coarse steps.
		_ = msg
	})
	if err != nil {
		return nil, fmt.Errorf("image %s: %w", spec.Image, err)
	}

	bundle := filepath.Join(cdir, "bundle")
	if err := os.MkdirAll(bundle, 0o755); err != nil {
		return nil, err
	}

	// Prepare overlay dirs + record mount params; the actual mount happens
	// inside nex-shim right before `runc run`, so runc cleanup can never
	// unmount it out from under the container start.
	upper := filepath.Join(cdir, "upper")
	work := filepath.Join(cdir, "work")
	rootfs := filepath.Join(bundle, "rootfs")
	for _, p := range []string{upper, work, rootfs} {
		if err := os.MkdirAll(p, 0o755); err != nil {
			return nil, err
		}
	}
	mountInfo := map[string]string{
		"lowerdir": img.Rootfs,
		"upperdir": upper,
		"workdir":  work,
		"target":   rootfs,
	}
	mb, _ := json.Marshal(mountInfo)
	if err := os.WriteFile(filepath.Join(cdir, "mount.json"), mb, 0o644); err != nil {
		return nil, err
	}

	// Per-container network identity files.
	resolv, hosts, hostname, err := d.networkFiles(cdir, spec.Name)
	if err != nil {
		return nil, err
	}

	ociSpec, err := d.buildSpec(spec, img, spec.HostDir, resolv, hosts, hostname)
	if err != nil {
		return nil, err
	}
	// Standard relative root.path inside the bundle.
	b, err := json.MarshalIndent(ociSpec, "", "  ")
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(bundle, "config.json"), b, 0o644); err != nil {
		return nil, err
	}

	// Console FIFO.
	fifo := filepath.Join(cdir, "console.in")
	if _, err := os.Stat(fifo); os.IsNotExist(err) {
		if err := syscallMknod(fifo); err != nil {
			return nil, fmt.Errorf("console fifo: %w", err)
		}
	}
	// Log files.
	if err := os.MkdirAll(filepath.Join(cdir, "logs"), 0o755); err != nil {
		return nil, err
	}

	st := &stateFile{
		Name: spec.Name, ServerID: spec.ServerID, Image: spec.Image,
		Status: "created",
	}
	if err := d.writeState(st); err != nil {
		return nil, err
	}
	// Persist published ports; Start needs them for iptables/DNAT but
	// only receives the container name.
	pb, _ := json.Marshal(publishedPorts(spec))
	if err := os.WriteFile(filepath.Join(cdir, "ports.json"), pb, 0o644); err != nil {
		return nil, err
	}
	return &runtime.Handle{Name: spec.Name, ContainerID: spec.Name, Status: "created"}, nil
}

// Start launches the per-container shim which runs `runc run` and
// supervises it until exit.
func (d *DriverImpl) Start(ctx context.Context, name string) error {
	cdir := d.bundleDir(name)
	if _, err := os.Stat(filepath.Join(cdir, "bundle", "config.json")); err != nil {
		return fmt.Errorf("container %s not created: %w", name, err)
	}
	if d.shim == "" {
		return errors.New("nex-shim binary not found")
	}
	// Clear any stale runc state from a previous crashed run.
	_, _ = d.runcCmd(ctx, "delete", "-f", name)

	// Bring up the container network (netns + veth + iptables). The OCI
	// spec joins the namespace by path; runc fails if it's missing.
	var ports []portAlloc
	if pb, err := os.ReadFile(filepath.Join(cdir, "ports.json")); err == nil {
		_ = json.Unmarshal(pb, &ports)
	}
	if err := d.ensureNetwork(ctx, name, ports); err != nil {
		return fmt.Errorf("container network: %w", err)
	}

	// Detach fully: own session, no stdio inheritance. Shim diagnostics
	// (mount failures etc.) go to logs/shim.log — without this they were
	// silently discarded, making first-start failures invisible.
	shimLog, err := os.OpenFile(filepath.Join(cdir, "logs", "shim.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err == nil {
		defer shimLog.Close()
	}
	cmd := exec.Command(d.shim, "-dir", cdir)
	cmd.SysProcAttr = detachedProcAttr()
	cmd.Stdin = nil
	cmd.Stdout = shimLog
	cmd.Stderr = shimLog
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start shim: %w", err)
	}
	// Reap zombie when shim exits.
	go func() { _ = cmd.Wait() }()

	// Mark running optimistically; shim confirms via state.json.
	if st, err := d.readState(name); err == nil {
		st.Status = "running"
		st.StartedAt = time.Now()
		_ = d.writeState(st)
	}
	return nil
}

// Stop sends SIGTERM via runc kill and waits up to timeout for exit.
func (d *DriverImpl) Stop(ctx context.Context, name string, timeout time.Duration) error {
	st, err := d.readState(name)
	if err != nil {
		return err
	}
	if st.Status != "running" {
		return nil
	}
	if _, err := d.runcCmd(ctx, "kill", name, "TERM"); err != nil {
		// Container may already be gone.
		if _, serr := d.runcCmd(ctx, "state", name); serr != nil {
			d.markExited(name, -1)
			return nil
		}
		return err
	}
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if s, err := d.readState(name); err == nil && s.Status == "exited" {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
	// Timed out — hard kill.
	_, _ = d.runcCmd(ctx, "kill", name, "KILL")
	d.waitExited(ctx, name, 10*time.Second)
	return nil
}

// Kill sends SIGKILL immediately.
func (d *DriverImpl) Kill(ctx context.Context, name string) error {
	if _, err := d.runcCmd(ctx, "kill", name, "KILL"); err != nil {
		if _, serr := d.runcCmd(ctx, "state", name); serr != nil {
			d.markExited(name, -1)
			return nil
		}
		return err
	}
	d.waitExited(ctx, name, 15*time.Second)
	return nil
}

func (d *DriverImpl) waitExited(ctx context.Context, name string, timeout time.Duration) {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if s, err := d.readState(name); err == nil && s.Status == "exited" {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(200 * time.Millisecond):
		}
	}
}

func (d *DriverImpl) markExited(name string, code int) {
	if st, err := d.readState(name); err == nil {
		st.Status = "exited"
		st.ExitCode = code
		st.FinishedAt = time.Now()
		_ = d.writeState(st)
	}
}

// Remove stops the container if needed, deletes the runc state, unmounts
// the overlay and deletes the container directory.
func (d *DriverImpl) Remove(ctx context.Context, name string) error {
	cdir := d.bundleDir(name)
	if st, err := d.readState(name); err == nil && st.Status == "running" {
		_, _ = d.runcCmd(ctx, "kill", name, "KILL")
		d.waitExited(ctx, name, 10*time.Second)
	}
	_, _ = d.runcCmd(ctx, "delete", "-f", name)
	d.teardownNetwork(ctx, name)
	d.teardownRootfs(cdir, filepath.Join(cdir, "bundle"))
	d.mu.Lock()
	if f, ok := d.stdinW[name]; ok {
		f.Close()
		delete(d.stdinW, name)
	}
	d.mu.Unlock()
	return os.RemoveAll(cdir)
}

// Inspect returns lifecycle state from our state file.
func (d *DriverImpl) Inspect(ctx context.Context, name string) (*runtime.Handle, error) {
	st, err := d.readState(name)
	if err != nil {
		return nil, err
	}
	h := &runtime.Handle{Name: st.Name, ContainerID: st.Name, Status: st.Status, ExitCode: st.ExitCode}
	// If we think it's running but runc disagrees, trust runc — but only
	// once the container has had time to come up: state.json flips to
	// "running" optimistically at Start, while `runc state` only appears
	// after the shim finishes mounting the overlay. Without this grace
	// window a slow first mount reads as "exited" and the panel shows a
	// bogus error on the first start after an agent restart.
	if st.Status == "running" && (st.StartedAt.IsZero() || time.Since(st.StartedAt) > 15*time.Second) {
		if out, err := d.runcCmd(ctx, "state", name); err != nil {
			// runc state gone → container died without shim reporting.
			d.markExited(name, -1)
			h.Status = "exited"
			h.ExitCode = -1
		} else {
			var rs struct {
				Status string `json:"status"`
			}
			if json.Unmarshal([]byte(out), &rs) == nil && rs.Status != "" && rs.Status != "running" && rs.Status != "created" && rs.Status != "paused" {
				d.markExited(name, -1)
				h.Status = "exited"
				h.ExitCode = -1
			}
		}
	}
	return h, nil
}

// Logs streams new output from the container's log files until ctx is
// cancelled or the container exits and output goes quiet.
func (d *DriverImpl) Logs(ctx context.Context, name string, stdout, stderr io.Writer) error {
	cdir := d.bundleDir(name)
	outPath := filepath.Join(cdir, "logs", "stdout.log")
	errPath := filepath.Join(cdir, "logs", "stderr.log")

	var outOff, errOff int64
	quiet := 0
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		outOff = tailFile(outPath, outOff, stdout)
		errOff = tailFile(errPath, errOff, stderr)

		st, _ := d.readState(name)
		running := st != nil && st.Status == "running"
		if !running {
			quiet++
			if quiet > 15 { // ~3s of silence after exit → done
				return nil
			}
		} else {
			quiet = 0
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}
}

// tailFile writes bytes appended since off to w; returns new offset.
func tailFile(path string, off int64, w io.Writer) int64 {
	f, err := os.Open(path)
	if err != nil {
		return off
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || fi.Size() < off {
		off = 0 // truncated/rotated
	}
	if _, err := f.Seek(off, io.SeekStart); err != nil {
		return off
	}
	n, _ := io.Copy(w, f)
	return off + n
}

// Stdin returns a writer for the container's console FIFO. The FIFO is
// opened non-blocking; writes fail silently dropped when no reader
// (container stopped) — matching the agent's tolerant console semantics.
func (d *DriverImpl) Stdin(ctx context.Context, name string) (io.WriteCloser, error) {
	fifo := filepath.Join(d.bundleDir(name), "console.in")
	d.mu.Lock()
	defer d.mu.Unlock()
	if w, ok := d.stdinW[name]; ok {
		return w, nil
	}
	f, err := openFIFOWriter(fifo)
	if err != nil {
		return nil, err
	}
	d.stdinW[name] = f
	return f, nil
}

// Stats reads cgroup v2 counters for the container.
func (d *DriverImpl) Stats(ctx context.Context, name string) (*runtime.ContainerStats, error) {
	cg := filepath.Join("/sys/fs/cgroup/nex", sanitizeName(name))
	st := &runtime.ContainerStats{}

	if b, err := os.ReadFile(filepath.Join(cg, "memory.current")); err == nil {
		st.MemoryUsed, _ = strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
	}
	if b, err := os.ReadFile(filepath.Join(cg, "memory.max")); err == nil {
		s := strings.TrimSpace(string(b))
		if s != "max" {
			st.MemoryLimit, _ = strconv.ParseInt(s, 10, 64)
		}
	}
	usage, err := readCPUUsage(cg)
	if err == nil {
		now := time.Now()
		d.mu.Lock()
		last := d.cpuLast[name]
		d.cpuLast[name] = cpuSample{usageUSec: usage, at: now}
		d.mu.Unlock()
		if !last.at.IsZero() {
			dt := now.Sub(last.at).Seconds()
			if dt > 0 {
				// usage_usec delta / wall time → fraction of all cores;
				// ×100 gives docker-style CPUPerc (100% = one core).
				st.CPUPercent = float64(usage-last.usageUSec) / 1e6 / dt * 100
			}
		}
	}
	if st.MemoryUsed == 0 && st.MemoryLimit == 0 {
		return nil, errors.New("cgroup stats unavailable")
	}
	return st, nil
}

// readCPUUsage sums usage_usec from cpu.stat (v2) — all threads.
func readCPUUsage(cg string) (int64, error) {
	f, err := os.Open(filepath.Join(cg, "cpu.stat"))
	if err != nil {
		return 0, err
	}
	defer f.Close()
	var total int64
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(line, "usage_usec ") {
			total, _ = strconv.ParseInt(strings.TrimSpace(strings.TrimPrefix(line, "usage_usec ")), 10, 64)
		}
	}
	return total, nil
}

// Ensure interface compliance.
var _ runtime.Driver = (*DriverImpl)(nil)
