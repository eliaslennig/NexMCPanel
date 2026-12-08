package agent

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/runtime"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// Version is stamped into hello messages; overridable at build time.
var Version = "0.1.0-dev"

func (a *Agent) reportResult(jobID string, success bool, errMsg string, data any, containerID string) {
	res := agentprotocol.JobResult{JobID: jobID, Success: success, Error: errMsg, ContainerID: containerID}
	if data != nil {
		if b, err := json.Marshal(data); err == nil {
			res.Data = b
		}
	}
	if err := a.sendMsg(agentprotocol.MsgJobResult, "", res); err != nil {
		// Best effort; the API will mark the job failed via timeout/reaper.
	}
}

func (a *Agent) reportProgress(jobID string, pct int, msg string) {
	_ = a.sendMsg(agentprotocol.MsgJobProgress, "", agentprotocol.JobProgress{
		JobID: jobID, Progress: pct, Message: msg,
	})
}

func (a *Agent) reportStatus(serverID, status, containerID string) {
	_ = a.sendMsg(agentprotocol.MsgServerStatus, "", agentprotocol.ServerStatusChange{
		ServerID: serverID, Status: status, ContainerID: containerID,
	})
}

// executeJob runs a dispatched job asynchronously and reports the result.
func (a *Agent) executeJob(ctx context.Context, job *agentprotocol.Job) {
	var err error
	var data any
	var containerID string

	switch job.Type {
	case "server.install":
		err = a.jobInstall(ctx, job)
	case "server.start":
		containerID, err = a.jobStart(ctx, job)
	case "server.stop":
		err = a.jobStop(ctx, job, false)
	case "server.restart":
		err = a.jobStop(ctx, job, false)
		if err == nil {
			containerID, err = a.jobStart(ctx, job)
		}
	case "server.kill":
		err = a.jobKill(ctx, job)
	case "server.delete":
		err = a.jobDelete(ctx, job)
	case "backup.create":
		data, err = a.backupCreateJob(ctx, job)
	case "backup.restore":
		err = a.backupRestoreJob(ctx, job)
	case "agent.update":
		err = a.jobSelfUpdate(ctx, job)
	default:
		err = fmt.Errorf("unsupported job type %q", job.Type)
	}

	a.reportResult(job.ID, err == nil, errString(err), data, containerID)

	// A successful self-update swapped our own binary; exit so systemd
	// restarts us into the new version. Delay lets the job result flush.
	if job.Type == "agent.update" && err == nil {
		time.AfterFunc(1500*time.Millisecond, func() { os.Exit(0) })
	}
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func (a *Agent) getRuntime(serverID string) *serverRuntime {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.servers[serverID]
}

func (a *Agent) putRuntime(serverID string, rt *serverRuntime) {
	a.mu.Lock()
	a.servers[serverID] = rt
	a.mu.Unlock()
}

func (a *Agent) dropRuntime(serverID string) {
	a.mu.Lock()
	if rt := a.servers[serverID]; rt != nil && rt.logCancel != nil {
		rt.logCancel()
	}
	delete(a.servers, serverID)
	a.mu.Unlock()
}

// ---- install ---------------------------------------------------------------

func (a *Agent) jobInstall(ctx context.Context, job *agentprotocol.Job) error {
	spec := job.Server
	if spec == nil {
		return errors.New("job missing server spec")
	}
	dir, err := a.serverDir(spec)
	if err != nil {
		return err
	}
	spec.Dir = dir

	a.reportStatus(spec.ID, "installing", "")
	a.reportProgress(job.ID, 5, "preparing directory")

	// Image-based templates (e.g. itzg/*, lloesche/*) ship a ready server in
	// the image and have no install steps; the bind-mounted dir is enough.
	if len(spec.InstallSteps) > 0 {
		if err := runInstallSteps(ctx, a.driver, dir, spec.InstallSteps, spec.Env, func(pct int, msg string) {
			a.reportProgress(job.ID, pct, msg)
		}); err != nil {
			a.reportStatus(spec.ID, "error", "")
			return err
		}
		// The agent runs as root; hand everything it wrote to the
		// unprivileged container uid or the server can't read its jar.
		runtime.ChownDataTree(dir)
	}

	a.reportProgress(job.ID, 95, "install complete")
	a.reportStatus(spec.ID, "stopped", "")
	return nil
}

// ---- lifecycle -------------------------------------------------------------

func containerSpec(spec *agentprotocol.ServerSpec, dir string) *runtime.Spec {
	workDir := spec.WorkDir
	if workDir == "" {
		workDir = "/data"
	}
	env := make(map[string]string, len(spec.Env)+2)
	for k, v := range spec.Env {
		env[k] = v
	}
	memMB := spec.MemoryMB
	if memMB <= 0 {
		memMB = 1024
	}
	ports := map[int]int{}
	for _, p := range spec.Ports {
		ports[p] = p
	}
	return &runtime.Spec{
		Name:        runtime.ContainerName(spec.ID),
		Image:       spec.Image,
		WorkDir:     workDir,
		HostDir:     dir,
		Env:         env,
		MemoryMB:    memMB,
		MemoryMinMB: spec.MemoryMinMB,
		CPUPercent:  spec.CPUPercent,
		Ports:       ports,
		UDPPorts:    spec.UDPPorts,
		Command:     spec.Startup,
		// Run as the owner of the server dir so the bind-mounted data is
		// readable/writable inside the container. Deriving from the dir
		// (not the agent's uid) stays correct whether the agent runs
		// unprivileged or as root — the container gets no capabilities,
		// so the uid must match the data.
		User:     dirOwner(dir),
		ServerID: spec.ID,
	}
}

// dirOwner returns "uid:gid" of the server directory's owner, falling back
// to the agent's own uid:gid when the stat fails (see owner_unix.go /
// owner_other.go for the platform-specific stat).
func dirOwner(dir string) string {
	if uid, gid, ok := dirOwnerIDs(dir); ok {
		return fmt.Sprintf("%d:%d", uid, gid)
	}
	return fmt.Sprintf("%d:%d", os.Getuid(), os.Getgid())
}

func (a *Agent) jobStart(ctx context.Context, job *agentprotocol.Job) (string, error) {
	spec := job.Server
	if spec == nil {
		return "", errors.New("job missing server spec")
	}
	dir, err := a.serverDir(spec)
	if err != nil {
		return "", err
	}
	spec.Dir = dir
	name := runtime.ContainerName(spec.ID)

	// If we already track this server and its container is running, no-op.
	if rt := a.getRuntime(spec.ID); rt != nil && rt.Container != "" {
		if h, err := a.driver.Inspect(ctx, rt.Container); err == nil && h.Status == "running" {
			a.reportStatus(spec.ID, "running", h.ContainerID)
			return h.ContainerID, nil
		}
	}

	a.reportStatus(spec.ID, "starting", "")

	// If a container already exists, remove it so we recreate with the latest
	// spec (ports/env/resources/image/command may have changed in the panel).
	// The server must be stopped at this point; the running case was handled above.
	if _, err := a.driver.Inspect(ctx, name); err == nil {
		_ = a.driver.Stop(ctx, name, 10*time.Second)
		if err := a.driver.Remove(ctx, name); err != nil {
			a.reportStatus(spec.ID, "error", "")
			return "", fmt.Errorf("remove old container: %w", err)
		}
	}

	cs := containerSpec(spec, dir)
	if _, err := a.driver.Create(ctx, cs); err != nil {
		a.reportStatus(spec.ID, "error", "")
		return "", fmt.Errorf("create container: %w", err)
	}
	if err := a.driver.Start(ctx, name); err != nil {
		a.reportStatus(spec.ID, "error", "")
		return "", fmt.Errorf("start container: %w", err)
	}
	a.putRuntime(spec.ID, &serverRuntime{Spec: spec, Container: name})
	a.startLogStream(spec.ID, name)

	// Confirm the container actually came up. The shim marks state
	// "running" before runc exists, so poll until runc confirms or the
	// shim reports an exit — a single fixed sleep raced slow mounts.
	var h *runtime.Handle
	for i := 0; i < 40; i++ {
		time.Sleep(250 * time.Millisecond)
		hh, err := a.driver.Inspect(ctx, name)
		if err != nil {
			continue
		}
		if hh.Status == "running" {
			h = hh
			break
		}
		if hh.Status == "exited" {
			a.reportStatus(spec.ID, "error", "")
			return "", fmt.Errorf("container exited during startup (see logs/shim.log on the node)")
		}
	}
	if h == nil {
		a.reportStatus(spec.ID, "error", "")
		return "", fmt.Errorf("container did not reach running state")
	}
	a.reportStatus(spec.ID, "running", h.ContainerID)
	return h.ContainerID, nil
}

func (a *Agent) jobStop(ctx context.Context, job *agentprotocol.Job, kill bool) error {
	spec := job.Server
	if spec == nil {
		return errors.New("job missing server spec")
	}
	name := runtime.ContainerName(spec.ID)
	a.reportStatus(spec.ID, "stopping", "")

	var err error
	if kill {
		err = a.driver.Kill(ctx, name)
	} else {
		err = a.driver.Stop(ctx, name, 30*time.Second)
	}
	if err != nil {
		// Container may not exist; treat as already stopped.
		if _, ierr := a.driver.Inspect(ctx, name); ierr != nil {
			a.reportStatus(spec.ID, "stopped", "")
			return nil
		}
		a.reportStatus(spec.ID, "error", "")
		return err
	}
	a.reportStatus(spec.ID, "stopped", "")
	return nil
}

func (a *Agent) jobKill(ctx context.Context, job *agentprotocol.Job) error {
	if job.Server == nil {
		return errors.New("job missing server spec")
	}
	name := runtime.ContainerName(job.Server.ID)
	a.reportStatus(job.Server.ID, "stopping", "")
	if err := a.driver.Kill(ctx, name); err != nil {
		if _, ierr := a.driver.Inspect(ctx, name); ierr != nil {
			a.reportStatus(job.Server.ID, "stopped", "")
			return nil
		}
		return err
	}
	a.reportStatus(job.Server.ID, "crashed", "")
	return nil
}

func (a *Agent) jobDelete(ctx context.Context, job *agentprotocol.Job) error {
	if job.Server == nil {
		return errors.New("job missing server spec")
	}
	spec := job.Server
	name := runtime.ContainerName(spec.ID)

	a.dropRuntime(spec.ID)
	_ = a.driver.Stop(ctx, name, 10*time.Second)
	if err := a.driver.Remove(ctx, name); err != nil {
		// Not fatal: container may never have existed.
		if _, ierr := a.driver.Inspect(ctx, name); ierr == nil {
			return fmt.Errorf("remove container: %w", err)
		}
	}
	a.reportStatus(spec.ID, "stopped", "")
	return nil
}

// ---- console ---------------------------------------------------------------

// startLogStream attaches to container logs and forwards lines to the API.
func (a *Agent) startLogStream(serverID, containerName string) {
	rt := a.getRuntime(serverID)
	if rt == nil {
		return
	}
	if rt.logCancel != nil {
		rt.logCancel()
	}
	ctx, cancel := context.WithCancel(context.Background())
	rt.logCancel = cancel
	a.putRuntime(serverID, rt)

	go func() {
		defer cancel()
		pr, pw := io.Pipe()
		go func() {
			defer pw.Close()
			_ = a.driver.Logs(ctx, containerName, pw, pw)
		}()
		scanner := bufio.NewScanner(pr)
		scanner.Buffer(make([]byte, 64*1024), 1024*1024)
		for scanner.Scan() {
			line := scanner.Text()
			if line == "" {
				continue
			}
			_ = a.sendMsg(agentprotocol.MsgLogLine, "", agentprotocol.LogLine{
				ServerID: serverID, Line: line, Stream: "stdout",
			})
		}
	}()
}

// writeStdin forwards a console command to the container.
func (a *Agent) writeStdin(serverID, line string) {
	rt := a.getRuntime(serverID)
	if rt == nil || rt.Container == "" {
		return
	}
	a.mu.Lock()
	ch := a.stdinByID[serverID]
	a.mu.Unlock()
	if ch == nil {
		// Lazily create an attach pipe.
		w, err := a.driver.Stdin(context.Background(), rt.Container)
		if err != nil {
			return
		}
		nch := make(chan string, 64)
		a.mu.Lock()
		a.stdinByID[serverID] = nch
		a.mu.Unlock()
		go func() {
			defer func() {
				// The attach dies with the container (stop/restart) — drop
				// the stale channel so the next command re-attaches instead
				// of silently discarding input forever.
				a.mu.Lock()
				if a.stdinByID[serverID] == nch {
					delete(a.stdinByID, serverID)
				}
				a.mu.Unlock()
				_ = w.Close()
			}()
			for l := range nch {
				if _, err := w.Write([]byte(l + "\n")); err != nil {
					return
				}
			}
		}()
		ch = nch
	}
	select {
	case ch <- line:
	default:
	}
}

var _ = strings.TrimSpace
