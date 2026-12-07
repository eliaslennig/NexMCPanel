package agent

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// jobSelfUpdate downloads a new nex-agent binary from the control plane,
// verifies its sha256, swaps it over the running executable and lets the
// service manager restart us (systemd Restart=always). On success the caller
// schedules a delayed os.Exit so the job result reaches the API first.
//
// Params: url (panel download URL), sha256, version, size (optional bytes).
func (a *Agent) jobSelfUpdate(ctx context.Context, job *agentprotocol.Job) error {
	rawURL := strings.TrimSpace(job.Params["url"])
	wantSum := strings.ToLower(strings.TrimSpace(job.Params["sha256"]))
	if rawURL == "" || wantSum == "" {
		return fmt.Errorf("agent.update requires url and sha256 params")
	}
	u, err := url.Parse(rawURL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return fmt.Errorf("invalid update url %q", rawURL)
	}
	maxSize := int64(256 << 20) // 256 MiB cap for the agent binary
	if s := strings.TrimSpace(job.Params["size"]); s != "" {
		if n, err := strconv.ParseInt(s, 10, 64); err == nil && n > 0 {
			maxSize = n + 1<<20 // manifest size + slack
		}
	}

	exe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("resolve executable path: %w", err)
	}
	// /proc/self/exe may report "(deleted)" after an in-place swap; strip it.
	exe = strings.TrimSuffix(exe, " (deleted)")
	dir := filepath.Dir(exe)

	stage := filepath.Join(dir, fmt.Sprintf(".nex-agent-update-%d", os.Getpid()))
	tmp := stage + ".tmp"
	defer os.Remove(stage)
	defer os.Remove(tmp)

	a.reportProgress(job.ID, 5, "downloading agent update")
	if err := a.downloadUpdate(ctx, rawURL, tmp, maxSize, func(pct int) {
		a.reportProgress(job.ID, pct, "downloading")
	}); err != nil {
		return fmt.Errorf("download update: %w", err)
	}

	sum, err := fileSHA256(tmp)
	if err != nil {
		return err
	}
	if sum != wantSum {
		return fmt.Errorf("sha256 mismatch: got %s want %s", sum, wantSum)
	}
	if err := os.Chmod(tmp, 0o755); err != nil {
		return err
	}

	// Keep the previous binary for manual rollback.
	bak := exe + ".bak"
	if _, err := os.Stat(exe); err == nil {
		_ = copyFilePlain(exe, bak)
	}

	a.reportProgress(job.ID, 90, "swapping binary")
	if err := os.Rename(tmp, stage); err != nil {
		return fmt.Errorf("stage update: %w", err)
	}
	if err := os.Rename(stage, exe); err != nil {
		return fmt.Errorf("replace %s (binary dir not writable by agent user?): %w", exe, err)
	}

	// nex-shim supervises every container and must be swapped alongside —
	// older releases/jobs simply don't send the shim params.
	if strings.TrimSpace(job.Params["shim_url"]) != "" {
		if err := a.swapShim(ctx, job, dir); err != nil {
			return fmt.Errorf("nex-shim update: %w", err)
		}
	}

	a.reportProgress(job.ID, 100, "update installed, restarting")
	return nil
}

// swapShim downloads, verifies and atomically replaces the nex-shim binary
// sitting next to nex-agent. Running shims keep their old inode until their
// container exits; new starts pick up the new binary immediately.
func (a *Agent) swapShim(ctx context.Context, job *agentprotocol.Job, dir string) error {
	rawURL := strings.TrimSpace(job.Params["shim_url"])
	wantSum := strings.ToLower(strings.TrimSpace(job.Params["shim_sha256"]))
	u, err := url.Parse(rawURL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return fmt.Errorf("invalid shim update url %q", rawURL)
	}
	if wantSum == "" {
		return fmt.Errorf("missing shim_sha256")
	}
	maxSize := int64(64 << 20)
	if s := strings.TrimSpace(job.Params["shim_size"]); s != "" {
		if n, err := strconv.ParseInt(s, 10, 64); err == nil && n > 0 {
			maxSize = n + 1<<20
		}
	}

	stage := filepath.Join(dir, fmt.Sprintf(".nex-shim-update-%d", os.Getpid()))
	tmp := stage + ".tmp"
	defer os.Remove(stage)
	defer os.Remove(tmp)

	if err := a.downloadUpdate(ctx, rawURL, tmp, maxSize, func(int) {}); err != nil {
		return fmt.Errorf("download shim update: %w", err)
	}
	sum, err := fileSHA256(tmp)
	if err != nil {
		return err
	}
	if sum != wantSum {
		return fmt.Errorf("sha256 mismatch: got %s want %s", sum, wantSum)
	}
	if err := os.Chmod(tmp, 0o755); err != nil {
		return err
	}
	exe := filepath.Join(dir, "nex-shim")
	if _, err := os.Stat(exe); err == nil {
		_ = copyFilePlain(exe, exe+".bak")
	}
	if err := os.Rename(tmp, stage); err != nil {
		return fmt.Errorf("stage shim update: %w", err)
	}
	return os.Rename(stage, exe)
}

// downloadUpdate fetches url to dest with node-token auth headers, reporting
// progress via cb (0-90 percent of the download phase).
func (a *Agent) downloadUpdate(ctx context.Context, rawURL, dest string, maxBytes int64, cb func(int)) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+a.cfg.Token)
	req.Header.Set("X-Nex-Node", a.cfg.NodeID)

	client := &http.Client{Timeout: 10 * time.Minute}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength > maxBytes {
		return fmt.Errorf("update exceeds size limit")
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o750); err != nil {
		return err
	}
	f, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o750)
	if err != nil {
		return err
	}
	written, err := io.Copy(f, io.LimitReader(resp.Body, maxBytes+1))
	cerr := f.Close()
	if err != nil {
		os.Remove(dest)
		return err
	}
	if cerr != nil {
		os.Remove(dest)
		return cerr
	}
	if written > maxBytes {
		os.Remove(dest)
		return fmt.Errorf("update exceeds size limit")
	}
	return nil
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func copyFilePlain(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	cerr := out.Close()
	if err != nil {
		return err
	}
	return cerr
}
