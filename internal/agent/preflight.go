package agent

import (
	"log/slog"
	"os/exec"
	"runtime"
	"strings"
)

// preflightDeps ensures the OS tools NexRuntime shells out to exist.
// The auto-updater only swaps our binaries — it never installs packages —
// so an existing node upgraded across a release that adds a dependency
// (e.g. iptables for port publishing) would fail every container start.
// On Debian/Ubuntu we fix that here with a one-shot apt install; on any
// other distro we just warn and let container starts surface the error.
func preflightDeps() {
	if runtime.GOOS != "linux" {
		return
	}
	// binary name -> apt package
	deps := map[string]string{
		"runc":     "runc",
		"ip":       "iproute2",
		"iptables": "iptables",
		"sysctl":   "procps",
	}
	var missing []string
	for bin, pkg := range deps {
		if _, err := exec.LookPath(bin); err != nil {
			missing = append(missing, pkg)
		}
	}
	if len(missing) == 0 {
		return
	}
	// dedupe packages (map iteration order is random)
	seen := map[string]bool{}
	var pkgs []string
	for _, p := range missing {
		if !seen[p] {
			seen[p] = true
			pkgs = append(pkgs, p)
		}
	}
	if _, err := exec.LookPath("apt-get"); err != nil {
		slog.Warn("missing runtime dependencies, no apt-get to install them",
			"packages", strings.Join(pkgs, ","))
		return
	}
	slog.Info("installing missing runtime dependencies", "packages", strings.Join(pkgs, ","))
	if out, err := exec.Command("apt-get", "update", "-qq").CombinedOutput(); err != nil {
		slog.Warn("apt-get update failed during dependency preflight", "err", err, "out", string(out))
		return
	}
	args := append([]string{"install", "-y", "-qq"}, pkgs...)
	if out, err := exec.Command("apt-get", args...).CombinedOutput(); err != nil {
		slog.Warn("dependency install failed — container networking may not work",
			"err", err, "out", string(out))
		return
	}
	slog.Info("runtime dependencies installed", "packages", strings.Join(pkgs, ","))
}
