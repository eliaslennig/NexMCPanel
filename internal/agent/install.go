package agent

import (
	"archive/zip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/nex-sh/nex/internal/files"
	"github.com/nex-sh/nex/pkg/agentprotocol"
)

const (
	mojangManifestURL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
	maxDownloadBytes  = 512 << 20 // 512 MiB cap for server jars
)

var httpClient = &http.Client{Timeout: 10 * time.Minute}

// fetchJSON GETs a URL and returns the body capped at 8 MiB.
func fetchJSON(ctx context.Context, rawURL string) ([]byte, error) {
	if err := validateDownloadURL(rawURL); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: HTTP %d", rawURL, resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 8<<20))
}

// runInstallSteps executes template install steps inside dir.
// progress receives (percent, message); percent is within [0,100].
func runInstallSteps(ctx context.Context, dir string, steps []agentprotocol.InstallStep, env map[string]string, progress func(int, string)) error {
	if len(steps) == 0 {
		return fmt.Errorf("template defines no install steps")
	}
	for i, step := range steps {
		pct := 5 + (i*90)/len(steps)
		progress(pct, fmt.Sprintf("step %d/%d: %s", i+1, len(steps), step.Type))
		step = expandStepEnv(step, env)
		if err := runStep(ctx, dir, step, env); err != nil {
			return fmt.Errorf("install step %d (%s): %w", i+1, step.Type, err)
		}
	}
	progress(95, "install steps complete")
	return nil
}

// expandStepEnv substitutes ${VAR} placeholders in step fields.
func expandStepEnv(step agentprotocol.InstallStep, env map[string]string) agentprotocol.InstallStep {
	expand := func(s string) string {
		return os.Expand(s, func(k string) string {
			if v, ok := env[k]; ok {
				return v
			}
			return ""
		})
	}
	step.Version = expand(step.Version)
	step.URL = expand(step.URL)
	step.Dest = expand(step.Dest)
	step.Path = expand(step.Path)
	step.Content = expand(step.Content)
	return step
}

func runStep(ctx context.Context, dir string, step agentprotocol.InstallStep, env map[string]string) error {
	switch step.Type {
	case "minecraft_java":
		return installMinecraftJava(ctx, dir, step.Version)
	case "download":
		return downloadFile(ctx, dir, step.URL, step.Dest)
	case "write_file":
		return files.WriteFile(dir, step.Path, []byte(step.Content))
	case "mkdir":
		return files.Mkdir(dir, step.Path)
	default:
		return fmt.Errorf("unsupported install step type %q", step.Type)
	}
}

// installMinecraftJava resolves a Minecraft Java server version and downloads
// the official server jar. It never executes downloaded code.
func installMinecraftJava(ctx context.Context, dir, version string) error {
	jarURL, err := resolveMinecraftJar(ctx, version)
	if err != nil {
		return err
	}
	return downloadTo(ctx, jarURL, filepath.Join(dir, "server.jar"), maxDownloadBytes)
}

func resolveMinecraftJar(ctx context.Context, version string) (string, error) {
	manifest, err := fetchJSON(ctx, mojangManifestURL)
	if err != nil {
		return "", fmt.Errorf("fetch version manifest: %w", err)
	}
	var m struct {
		Latest struct {
			Release  string `json:"release"`
			Snapshot string `json:"snapshot"`
		} `json:"latest"`
		Versions []struct {
			ID  string `json:"id"`
			URL string `json:"url"`
		} `json:"versions"`
	}
	if err := json.Unmarshal(manifest, &m); err != nil {
		return "", fmt.Errorf("parse version manifest: %w", err)
	}

	target := version
	if target == "" || target == "latest" || target == "latest.release" {
		target = m.Latest.Release
	}
	var versionURL string
	for _, v := range m.Versions {
		if v.ID == target {
			versionURL = v.URL
			break
		}
	}
	if versionURL == "" {
		return "", fmt.Errorf("minecraft version %q not found", target)
	}

	vd, err := fetchJSON(ctx, versionURL)
	if err != nil {
		return "", fmt.Errorf("fetch version metadata: %w", err)
	}
	var vm struct {
		Downloads struct {
			Server struct {
				URL string `json:"url"`
			} `json:"server"`
		} `json:"downloads"`
	}
	if err := json.Unmarshal(vd, &vm); err != nil {
		return "", fmt.Errorf("parse version metadata: %w", err)
	}
	if vm.Downloads.Server.URL == "" {
		return "", fmt.Errorf("no server jar for version %q", target)
	}
	if err := validateDownloadURL(vm.Downloads.Server.URL); err != nil {
		return "", err
	}
	return vm.Downloads.Server.URL, nil
}

// validateDownloadURL enforces https and rejects obvious abuse.
func validateDownloadURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("invalid download url: %w", err)
	}
	if u.Scheme != "https" {
		return fmt.Errorf("download url must use https, got %q", u.Scheme)
	}
	if u.User != nil {
		return fmt.Errorf("download url must not contain credentials")
	}
	host := strings.ToLower(u.Hostname())
	// Mojang/Piston endpoints and common CDNs are acceptable; the template
	// layer is admin-controlled, so we only enforce transport security here.
	_ = host
	return nil
}

func downloadFile(ctx context.Context, dir, rawURL, dest string) error {
	if err := validateDownloadURL(rawURL); err != nil {
		return err
	}
	if dest == "" || filepath.IsAbs(dest) || strings.Contains(dest, "..") {
		return fmt.Errorf("invalid download destination %q", dest)
	}
	return downloadTo(ctx, rawURL, filepath.Join(dir, filepath.FromSlash(dest)), maxDownloadBytes)
}

func downloadTo(ctx context.Context, rawURL, dest string, maxBytes int64) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download %s: HTTP %d", rawURL, resp.StatusCode)
	}
	if resp.ContentLength > maxBytes {
		return fmt.Errorf("download exceeds %d byte limit", maxBytes)
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o750); err != nil {
		return err
	}
	tmp := dest + ".nex-tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
	if err != nil {
		return err
	}
	written, err := io.Copy(f, io.LimitReader(resp.Body, maxBytes+1))
	cerr := f.Close()
	if err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if cerr != nil {
		_ = os.Remove(tmp)
		return cerr
	}
	if written > maxBytes {
		_ = os.Remove(tmp)
		return fmt.Errorf("download exceeds %d byte limit", maxBytes)
	}
	return os.Rename(tmp, dest)
}

var _ = zip.NewReader // reserved: some templates may distribute jars as zips later
