// nex-shim supervises one NexRuntime container: it execs `runc run` with
// the container's console FIFO and log files wired up, waits for exit and
// records the exit status into state.json. One shim per container; it is
// spawned detached by nex-agent and survives agent restarts, which is what
// lets containers keep running and consoles keep working across agent
// upgrades.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

// version is stamped at build time: -ldflags "-X main.version=vX.Y.Z".
var version = "dev"

type stateFile struct {
	Name       string    `json:"name"`
	ServerID   string    `json:"server_id"`
	Image      string    `json:"image"`
	Status     string    `json:"status"`
	ExitCode   int       `json:"exit_code"`
	StartedAt  time.Time `json:"started_at,omitempty"`
	FinishedAt time.Time `json:"finished_at,omitempty"`
}

func main() {
	dir := flag.String("dir", "", "container state dir (contains bundle/, logs/, console.in, state.json)")
	runc := flag.String("runc", "runc", "runc binary")
	flag.Parse()
	if *dir == "" {
		fmt.Fprintln(os.Stderr, "nex-shim: -dir required")
		os.Exit(2)
	}

	name := filepath.Base(*dir)
	bundle := filepath.Join(*dir, "bundle")
	fifo := filepath.Join(*dir, "console.in")
	logDir := filepath.Join(*dir, "logs")
	statePath := filepath.Join(*dir, "state.json")

	// Any fatal error below must leave state.json at "exited" — the agent
	// marks the container running optimistically before spawning us, so a
	// silent exit would leave a phantom "running" record forever.
	fail := func(format string, args ...any) {
		st := readState(statePath)
		st.Name = name
		st.Status = "exited"
		st.ExitCode = 1
		st.FinishedAt = time.Now()
		writeState(statePath, st)
		fmt.Fprintf(os.Stderr, "nex-shim: "+format+"\n", args...)
		os.Exit(1)
	}

	// Console stdin: open the FIFO read-write so we never block and the
	// agent's writers always find a reader.
	fifoF, err := os.OpenFile(fifo, os.O_RDWR, 0)
	if err != nil {
		fail("fifo: %v", err)
	}
	defer fifoF.Close()

	outF, err := os.OpenFile(filepath.Join(logDir, "stdout.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		fail("stdout log: %v", err)
	}
	defer outF.Close()
	errF, err := os.OpenFile(filepath.Join(logDir, "stderr.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		fail("stderr log: %v", err)
	}
	defer errF.Close()

	// Mark running (agent may have written it already; keep fields).
	st := readState(statePath)
	st.Name = name
	st.Status = "running"
	if st.StartedAt.IsZero() {
		st.StartedAt = time.Now()
	}
	writeState(statePath, st)

	// Mount the container rootfs overlay ourselves, immediately before
	// runc run — after every runc delete — so runc's rootfs cleanup can
	// never unmount it out from under the start.
	unmount, err := mountOverlay(*dir)
	if err != nil {
		fail("%v", err)
	}
	defer unmount()

	cmd := exec.Command(*runc, "run", "--bundle", bundle, name)
	cmd.Stdin = fifoF
	cmd.Stdout = outF
	cmd.Stderr = errF
	// Own process group so signals to the agent don't hit us.
	cmd.SysProcAttr = detachedAttr()

	runErr := cmd.Run()

	code := 0
	if runErr != nil {
		if ee, ok := runErr.(*exec.ExitError); ok {
			code = ee.ExitCode()
		} else {
			code = -1
		}
	}
	st = readState(statePath)
	st.Status = "exited"
	st.ExitCode = code
	st.FinishedAt = time.Now()
	writeState(statePath, st)
}

func readState(path string) stateFile {
	var st stateFile
	if b, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(b, &st)
	}
	return st
}

func writeState(path string, st stateFile) {
	b, err := json.Marshal(st)
	if err != nil {
		return
	}
	_ = os.WriteFile(path, b, 0o644)
}
