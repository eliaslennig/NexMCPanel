package api

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/audit"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/internal/jobs"
	"github.com/eliaslennig/NexMCPanel/internal/nodes"
)

// Self-hosted release repository. Two sources, remote preferred:
//
//	Remote (website mirror, cfg.ReleasesURL e.g. https://nexmcpanel.xyz/releases):
//	  <url>/latest                     -> "v1.2.3"
//	  <url>/<version>/manifest.json    -> release descriptor (sha256 + sizes)
//	  <url>/<version>/<artifact>       -> nex-api | nex-agent | panel.tar.gz
//
//	Local (cfg.ReleasesDir, fallback when remote is unreachable or
//	NEX_RELEASES_URL=local):
//	  <dir>/latest, <dir>/<version>/manifest.json, <dir>/<version>/<artifact>
//
// Apply/rollback logic is identical for both; remote artifacts are downloaded
// to a temp cache, sha256-verified, then installed like local files.

type updateFile struct {
	Path   string `json:"path"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

type releaseManifest struct {
	Version    string                `json:"version"`
	ReleasedAt string                `json:"released_at"`
	Notes      string                `json:"notes,omitempty"`
	Files      map[string]updateFile `json:"files"`
}

var releaseVersionRe = regexp.MustCompile(`^v?[0-9][0-9A-Za-z.+-]{0,63}$`)

// releaseCompare compares release versions ignoring a leading "v".
func releaseCompare(a, b string) int {
	return compareVer(strings.TrimPrefix(a, "v"), strings.TrimPrefix(b, "v"))
}

// remoteMode reports whether updates are fetched from the website mirror.
func (d *deps) remoteMode() bool {
	u := strings.TrimSpace(d.cfg.ReleasesURL)
	return u != "" && !strings.EqualFold(u, "local")
}

func (d *deps) releasesBase() string {
	return strings.TrimRight(strings.TrimSpace(d.cfg.ReleasesURL), "/")
}

// remoteHTTP fetches release metadata/artifacts from the website mirror.
var remoteHTTP = &http.Client{Timeout: 10 * time.Minute}

// metaCache caches tiny JSON/text responses (latest pointer, manifests).
var metaCache sync.Map // url -> metaCacheEntry

type metaCacheEntry struct {
	body []byte
	at   time.Time
}

const metaCacheTTL = 60 * time.Second

func (d *deps) remoteGet(ctx context.Context, path string, maxBytes int64) ([]byte, error) {
	url := d.releasesBase() + path
	if maxBytes <= 1<<20 {
		if e, ok := metaCache.Load(url); ok {
			if ce := e.(metaCacheEntry); time.Since(ce.at) < metaCacheTTL {
				return ce.body, nil
			}
		}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := remoteHTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: HTTP %d", url, resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes))
	if err != nil {
		return nil, err
	}
	if maxBytes <= 1<<20 {
		metaCache.Store(url, metaCacheEntry{body: body, at: time.Now()})
	}
	return body, nil
}

// remoteLatest reads the website's "latest" pointer.
func (d *deps) remoteLatest(ctx context.Context) (string, error) {
	body, err := d.remoteGet(ctx, "/latest", 1<<16)
	if err != nil {
		return "", err
	}
	v := strings.TrimSpace(string(body))
	if !validReleaseVersion(v) {
		return "", fmt.Errorf("invalid latest pointer %q", v)
	}
	return v, nil
}

// remoteManifest fetches <version>/manifest.json from the website.
func (d *deps) remoteManifest(ctx context.Context, version string) (*releaseManifest, error) {
	if !validReleaseVersion(version) {
		return nil, fmt.Errorf("invalid version %q", version)
	}
	body, err := d.remoteGet(ctx, "/"+version+"/manifest.json", 1<<20)
	if err != nil {
		return nil, err
	}
	var m releaseManifest
	if err := json.Unmarshal(body, &m); err != nil {
		return nil, fmt.Errorf("corrupt remote manifest for %s", version)
	}
	return &m, nil
}

// fetchRemoteArtifact downloads a release artifact from the website into a
// cache dir, verifies sha256/size and returns the local path.
func (d *deps) fetchRemoteArtifact(ctx context.Context, version string, f updateFile) (string, error) {
	if !validReleaseVersion(version) {
		return "", fmt.Errorf("invalid version %q", version)
	}
	clean := filepath.Clean(f.Path)
	if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
		return "", fmt.Errorf("artifact path escapes release dir")
	}
	dir := filepath.Join(os.TempDir(), "nex-releases", version)
	dest := filepath.Join(dir, filepath.Base(clean))
	if fileExists(dest) {
		if err := verifyArtifact(dest, f); err == nil {
			return dest, nil
		}
		_ = os.Remove(dest) // corrupt cache entry, re-download
	}
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return "", err
	}
	tmp := dest + ".dl"
	_ = os.Remove(tmp)

	url := d.releasesBase() + "/" + version + "/" + strings.TrimPrefix(clean, "./")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	resp, err := remoteHTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("GET %s: HTTP %d", url, resp.StatusCode)
	}
	limit := f.Size + (8 << 20)
	if limit <= 0 {
		limit = 512 << 20
	}
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return "", err
	}
	written, err := io.Copy(out, io.LimitReader(resp.Body, limit+1))
	cerr := out.Close()
	if err != nil {
		_ = os.Remove(tmp)
		return "", err
	}
	if cerr != nil {
		_ = os.Remove(tmp)
		return "", cerr
	}
	if written > limit {
		_ = os.Remove(tmp)
		return "", fmt.Errorf("artifact exceeds size limit")
	}
	if err := verifyArtifact(tmp, f); err != nil {
		_ = os.Remove(tmp)
		return "", fmt.Errorf("downloaded artifact failed verification: %w", err)
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return "", err
	}
	return dest, nil
}

// manifestFor returns the release manifest, preferring the website mirror and
// falling back to the local releases dir.
func (d *deps) manifestFor(ctx context.Context, version string) (*releaseManifest, error) {
	if d.remoteMode() {
		if m, err := d.remoteManifest(ctx, version); err == nil {
			return m, nil
		}
	}
	return d.loadReleaseManifest(version)
}

// latestReleaseVersion resolves "latest" from the website mirror first,
// falling back to the local releases dir.
func (d *deps) latestReleaseVersionCtx(ctx context.Context) (string, error) {
	if d.remoteMode() {
		if v, err := d.remoteLatest(ctx); err == nil {
			return v, nil
		}
	}
	return d.latestReleaseVersion()
}

func validReleaseVersion(v string) bool {
	return releaseVersionRe.MatchString(v) && !strings.Contains(v, "..")
}

// latestReleaseVersion reads the "latest" pointer file, falling back to the
// highest version directory found.
func (d *deps) latestReleaseVersion() (string, error) {
	dir := d.cfg.ReleasesDir
	if b, err := os.ReadFile(filepath.Join(dir, "latest")); err == nil {
		v := strings.TrimSpace(string(b))
		if validReleaseVersion(v) {
			return v, nil
		}
	}
	ents, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	best := ""
	for _, e := range ents {
		if !e.IsDir() || !validReleaseVersion(e.Name()) {
			continue
		}
		if best == "" || releaseCompare(e.Name(), best) > 0 {
			best = e.Name()
		}
	}
	if best == "" {
		return "", fmt.Errorf("no releases published")
	}
	return best, nil
}

func (d *deps) loadReleaseManifest(version string) (*releaseManifest, error) {
	if !validReleaseVersion(version) {
		return nil, fmt.Errorf("invalid version %q", version)
	}
	b, err := os.ReadFile(filepath.Join(d.cfg.ReleasesDir, version, "manifest.json"))
	if err != nil {
		return nil, fmt.Errorf("release %s not found", version)
	}
	var m releaseManifest
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, fmt.Errorf("corrupt manifest for %s", version)
	}
	return &m, nil
}

// artifactFor resolves a manifest file entry to a local path: remote mode
// downloads+verifies into a temp cache, local mode reads the releases dir.
func (d *deps) artifactFor(ctx context.Context, version string, f updateFile) (string, error) {
	if d.remoteMode() {
		return d.fetchRemoteArtifact(ctx, version, f)
	}
	return d.artifactPath(version, f)
}

// artifactPath resolves a manifest file entry inside the release dir,
// rejecting path traversal.
func (d *deps) artifactPath(version string, f updateFile) (string, error) {
	clean := filepath.Clean(f.Path)
	if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
		return "", fmt.Errorf("artifact path escapes release dir")
	}
	p := filepath.Join(d.cfg.ReleasesDir, version, clean)
	root := filepath.Clean(filepath.Join(d.cfg.ReleasesDir, version))
	if !strings.HasPrefix(p, root+string(os.PathSeparator)) {
		return "", fmt.Errorf("artifact path escapes release dir")
	}
	return p, nil
}

func sha256File(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

func verifyArtifact(path string, f updateFile) error {
	sum, size, err := sha256File(path)
	if err != nil {
		return err
	}
	if f.SHA256 != "" && !strings.EqualFold(sum, f.SHA256) {
		return fmt.Errorf("sha256 mismatch: got %s want %s", sum, f.SHA256)
	}
	if f.Size > 0 && size != f.Size {
		return fmt.Errorf("size mismatch: got %d want %d", size, f.Size)
	}
	return nil
}

// ---- endpoints ---------------------------------------------------------------

// handleSystemVersion reports the running nex-api build version.
func (d *deps) handleSystemVersion(w http.ResponseWriter, r *http.Request) {
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"version": Version}})
}

// handleUpdatesStatus returns the current vs. latest release plus per-component
// artifact metadata and local backup availability.
func (d *deps) handleUpdatesStatus(w http.ResponseWriter, r *http.Request) {
	latest, err := d.latestReleaseVersionCtx(r.Context())
	if err != nil {
		WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
			"current_version": Version, "latest_version": nil, "update_available": false,
			"error": "no releases published yet",
		}})
		return
	}
	m, err := d.manifestFor(r.Context(), latest)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	components := map[string]any{}
	for _, c := range []string{"nex-api", "nex-agent", "nex-shim", "panel"} {
		f, ok := m.Files[c]
		entry := map[string]any{"available": ok}
		if ok {
			entry["size"] = f.Size
			entry["sha256"] = f.SHA256
		}
		entry["backup_available"] = d.componentBackupExists(c)
		components[c] = entry
	}
	lastCheck, lastResult, lastVersion := getAutoStatus()
	var lastCheckJSON any
	if !lastCheck.IsZero() {
		lastCheckJSON = lastCheck
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"current_version":  Version,
		"latest_version":   latest,
		"update_available": releaseCompare(latest, Version) > 0,
		"released_at":      m.ReleasedAt,
		"notes":            m.Notes,
		"components":       components,
		"auto_update": map[string]any{
			"enabled":      d.cfg.AutoUpdate,
			"last_check":   lastCheckJSON,
			"last_result":  lastResult,
			"last_version": lastVersion,
		},
	}})
}

// componentBackupExists reports whether a rollback artifact exists locally.
func (d *deps) componentBackupExists(component string) bool {
	switch component {
	case "nex-api", "nex-agent", "nex-shim":
		target, err := d.componentTarget(component)
		return err == nil && fileExists(target+".bak")
	case "panel":
		return dirExists(d.cfg.PanelDir + ".bak")
	}
	return false
}

// componentTarget resolves the on-disk install target for a host component.
func (d *deps) componentTarget(component string) (string, error) {
	switch component {
	case "nex-api":
		exe, err := os.Executable()
		if err != nil {
			return "", err
		}
		return filepath.Join(filepath.Dir(exe), "nex-api"), nil
	case "nex-agent":
		exe, err := os.Executable()
		if err != nil {
			return "", err
		}
		p := filepath.Join(filepath.Dir(exe), "nex-agent")
		if !fileExists(p) {
			return "", fmt.Errorf("nex-agent binary not found next to nex-api")
		}
		return p, nil
	case "nex-shim":
		exe, err := os.Executable()
		if err != nil {
			return "", err
		}
		return filepath.Join(filepath.Dir(exe), "nex-shim"), nil
	case "panel":
		return d.cfg.PanelDir, nil
	}
	return "", fmt.Errorf("unknown component %q", component)
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

func dirExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}

// handleUpdateDownload streams a release artifact. Requires an authenticated
// session (admin) — node agents use the node-token endpoint instead.
func (d *deps) handleUpdateDownload(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil || !p.IsAdmin {
		WriteError(w, http.StatusForbidden, "admin only")
		return
	}
	component := PathID(r, "component")
	version := r.URL.Query().Get("version")
	d.serveArtifact(w, r, component, version)
}

// handleAgentDownload serves release artifacts to node agents, authenticated
// by node token (same scheme as the agent websocket).
func (d *deps) handleAgentDownload(w http.ResponseWriter, r *http.Request) {
	nodeID := r.Header.Get("X-Nex-Node")
	authz := r.Header.Get("Authorization")
	if !strings.HasPrefix(authz, "Bearer ") || nodeID == "" {
		WriteError(w, http.StatusUnauthorized, "missing agent credentials")
		return
	}
	token := strings.TrimPrefix(authz, "Bearer ")
	ok, err := nodes.NodeTokenOK(r.Context(), d.pool, nodeID, token)
	if err != nil || !ok {
		WriteError(w, http.StatusUnauthorized, "invalid node credentials")
		return
	}
	component := PathID(r, "component")
	if component != "nex-agent" && component != "nex-shim" {
		WriteError(w, http.StatusForbidden, "agents may only download nex-agent and nex-shim")
		return
	}
	d.serveArtifact(w, r, component, r.URL.Query().Get("version"))
}

func (d *deps) serveArtifact(w http.ResponseWriter, r *http.Request, component, version string) {
	if version == "" {
		var err error
		version, err = d.latestReleaseVersionCtx(r.Context())
		if err != nil {
			WriteError(w, http.StatusNotFound, err.Error())
			return
		}
	}
	m, err := d.manifestFor(r.Context(), version)
	if err != nil {
		WriteError(w, http.StatusNotFound, err.Error())
		return
	}
	f, ok := m.Files[component]
	if !ok {
		WriteError(w, http.StatusNotFound, "component not in release "+version)
		return
	}
	path, err := d.artifactFor(r.Context(), version, f)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := verifyArtifact(path, f); err != nil {
		WriteError(w, http.StatusInternalServerError, "artifact corrupt: "+err.Error())
		return
	}
	w.Header().Set("X-Nex-Sha256", f.SHA256)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%s-%s", component, version))
	http.ServeFile(w, r, path)
}

// handleApplyUpdate installs a release component on the panel host.
func (d *deps) handleApplyUpdate(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil || !p.IsAdmin {
		WriteError(w, http.StatusForbidden, "admin only")
		return
	}
	component := PathID(r, "component")
	version := r.URL.Query().Get("version")
	if version == "" {
		var err error
		version, err = d.latestReleaseVersionCtx(r.Context())
		if err != nil {
			WriteError(w, http.StatusNotFound, err.Error())
			return
		}
	}
	// Don't race the auto-updater mid-sequence.
	if !autoUpdateMu.TryLock() {
		WriteError(w, http.StatusConflict, "an automatic update is currently running")
		return
	}
	defer autoUpdateMu.Unlock()
	// Gracefully stop host game servers before swapping binaries that
	// restart services; nex-api restores them via the boot hook, nex-agent
	// restores inline once it's back (jobs queue until reconnect).
	needsDrain := component == "nex-agent" || component == "nex-api"
	if needsDrain {
		d.drainServersForUpdate()
	}
	result, err := d.applyComponent(r.Context(), component, version)
	if err != nil {
		if needsDrain {
			d.restorePendingServers()
		}
		WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	switch component {
	case "nex-agent":
		d.restorePendingServers()
	case "nex-api":
		// API restarts itself; boot hook restores. Safety net below covers
		// a failed restart.
		d.schedulePendingRestore(60 * time.Second)
	}
	audit.Record(r.Context(), d.pool, r, p.UserID, "system.update", "component", component,
		map[string]any{"version": version, "result": result})
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"component": component, "version": version, "result": result,
	}})
}

// handleRollbackUpdate restores the previous local artifact (.bak / panel.bak).
func (d *deps) handleRollbackUpdate(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil || !p.IsAdmin {
		WriteError(w, http.StatusForbidden, "admin only")
		return
	}
	component := PathID(r, "component")
	needsDrain := component == "nex-agent" || component == "nex-api"
	if needsDrain {
		d.drainServersForUpdate()
	}
	result, err := d.rollbackComponent(component)
	if err != nil {
		if needsDrain {
			d.restorePendingServers()
		}
		WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	switch component {
	case "nex-agent":
		d.restorePendingServers()
	case "nex-api":
		d.schedulePendingRestore(60 * time.Second)
	}
	audit.Record(r.Context(), d.pool, r, p.UserID, "system.rollback", "component", component, nil)
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"component": component, "result": result,
	}})
}

// handleNodeAgentUpdate enqueues a self-update job for a node agent.
func (d *deps) handleNodeAgentUpdate(w http.ResponseWriter, r *http.Request) {
	id := PathID(r, "id")
	n, err := d.nodeByID(r.Context(), id)
	if err != nil {
		WriteError(w, http.StatusNotFound, "node not found")
		return
	}
	p := auth.FromContext(r.Context())
	if p == nil || (n.OwnerID != "" && n.OwnerID != p.UserID && !p.IsAdmin) || (n.OwnerID == "" && !p.IsAdmin) {
		WriteError(w, http.StatusForbidden, "not authorized")
		return
	}
	var req struct {
		Version string `json:"version"`
	}
	_ = DecodeJSON(r, &req) // empty body is fine
	version := strings.TrimSpace(req.Version)
	if version == "" {
		version, err = d.latestReleaseVersionCtx(r.Context())
		if err != nil {
			WriteError(w, http.StatusNotFound, err.Error())
			return
		}
	}
	m, err := d.manifestFor(r.Context(), version)
	if err != nil {
		WriteError(w, http.StatusNotFound, err.Error())
		return
	}
	f, ok := m.Files["nex-agent"]
	if !ok {
		WriteError(w, http.StatusNotFound, "release "+version+" has no nex-agent artifact")
		return
	}

	// In remote mode agents pull the binary straight from the website mirror
	// (public, sha256 still verified agent-side). Otherwise they download via
	// the panel's authenticated endpoint.
	var dlURL string
	if d.remoteMode() {
		dlURL = fmt.Sprintf("%s/%s/nex-agent", d.releasesBase(), version)
	} else {
		base := strings.ReplaceAll(d.cfg.PublicURL, "wss://", "https://")
		base = strings.ReplaceAll(base, "ws://", "http://")
		base = strings.TrimRight(base, "/")
		dlURL = fmt.Sprintf("%s/api/v1/agent/download/nex-agent?version=%s", base, version)
	}

	// Gracefully stop this node's game servers before its agent swaps its
	// own binary; they are restarted once the agent is back (jobs queue in
	// the DB while it's down).
	drained := d.drainNodeServersForUpdate(id)

	params := map[string]string{
		"url":     dlURL,
		"sha256":  f.SHA256,
		"version": version,
		"size":    fmt.Sprintf("%d", f.Size),
	}
	// nex-shim ships alongside the agent and must be swapped too — the
	// manifest only lists it for releases that include the binary.
	if sf, ok := m.Files["nex-shim"]; ok {
		var shimURL string
		if d.remoteMode() {
			shimURL = fmt.Sprintf("%s/%s/nex-shim", d.releasesBase(), version)
		} else {
			base := strings.ReplaceAll(d.cfg.PublicURL, "wss://", "https://")
			base = strings.ReplaceAll(base, "ws://", "http://")
			base = strings.TrimRight(base, "/")
			shimURL = fmt.Sprintf("%s/api/v1/agent/download/nex-shim?version=%s", base, version)
		}
		params["shim_url"] = shimURL
		params["shim_sha256"] = sf.SHA256
		params["shim_size"] = fmt.Sprintf("%d", sf.Size)
	}

	payload, _ := json.Marshal(map[string]any{
		"params": params,
	})
	job, err := jobs.Enqueue(r.Context(), d.pool, &jobs.Job{
		Type:        jobs.TypeAgentUpdate,
		Payload:     payload,
		NodeID:      id,
		CreatedBy:   p.UserID,
		MaxAttempts: 3,
	})
	if err != nil {
		if len(drained) > 0 {
			d.startServers(drained)
		}
		WriteError(w, http.StatusInternalServerError, "failed to enqueue update job")
		return
	}
	if len(drained) > 0 {
		// Give the agent time to download, swap and restart before the
		// start jobs are dispatched; they queue harmlessly regardless.
		go func() {
			time.Sleep(45 * time.Second)
			d.startServers(drained)
		}()
	}
	audit.Record(r.Context(), d.pool, r, p.UserID, "node.agent_update", "node", id,
		map[string]any{"version": version})
	WriteJSON(w, http.StatusAccepted, map[string]any{"data": map[string]any{
		"job_id": job.ID, "version": version,
	}})
}

// ---- apply / rollback ---------------------------------------------------------

// applyComponent installs a release artifact for a host component.
// nex-api restarts are deferred ~2s so this HTTP response can flush first;
// the detached helper survives via setsid and systemd completes the restart.
func (d *deps) applyComponent(ctx context.Context, component, version string) (string, error) {
	if component != "nex-api" && component != "nex-agent" && component != "nex-shim" && component != "panel" {
		return "", fmt.Errorf("unknown component %q", component)
	}
	m, err := d.manifestFor(ctx, version)
	if err != nil {
		return "", err
	}
	f, ok := m.Files[component]
	if !ok {
		return "", fmt.Errorf("release %s has no %s artifact", version, component)
	}
	src, err := d.artifactFor(ctx, version, f)
	if err != nil {
		return "", err
	}
	if err := verifyArtifact(src, f); err != nil {
		return "", fmt.Errorf("artifact verification failed: %w", err)
	}

	// Prefer the privileged helper: it performs the swap + restart as root,
	// so updates work regardless of directory ownership. Falls back to the
	// in-process path on dev machines / installs without the helper.
	if helperAvailable() {
		if component == "panel" {
			return runApplyHelper("panel", src)
		}
		return runApplyHelper("binary", component, src)
	}

	switch component {
	case "panel":
		return d.applyPanel(src)
	default:
		return d.applyBinary(component, src)
	}
}

// applyHelperPath is the root-owned updater helper installed by install.sh.
const applyHelperPath = "/usr/local/sbin/nex-apply"

func helperAvailable() bool {
	return fileExists(applyHelperPath)
}

// runApplyHelper invokes the privileged updater helper via passwordless sudo.
func runApplyHelper(args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	argv := append([]string{"-n", applyHelperPath}, args...)
	cmd := exec.CommandContext(ctx, "sudo", argv...)
	out, err := cmd.CombinedOutput()
	msg := strings.TrimSpace(string(out))
	if err != nil {
		return "", fmt.Errorf("%s failed: %v (%s)", applyHelperPath, err, msg)
	}
	return msg, nil
}

// applyBinary stages a new binary next to the running one, backs up the
// current binary to <name>.bak, atomically renames, then restarts the unit.
func (d *deps) applyBinary(component, src string) (string, error) {
	target, err := d.componentTarget(component)
	if err != nil {
		return "", err
	}
	stage := target + ".new"

	if err := copyFile(src, stage); err != nil {
		return "", fmt.Errorf("stage binary: %w", err)
	}
	if err := os.Chmod(stage, 0o755); err != nil {
		_ = os.Remove(stage)
		return "", err
	}
	// Verify the staged copy before touching the live binary.
	if st, err := os.Stat(stage); err != nil || st.Size() == 0 {
		_ = os.Remove(stage)
		return "", fmt.Errorf("staged binary is empty")
	}

	// Backup current binary for rollback.
	if fileExists(target) {
		if err := copyFile(target, target+".bak"); err != nil {
			_ = os.Remove(stage)
			return "", fmt.Errorf("backup current binary: %w", err)
		}
	}
	if err := os.Rename(stage, target); err != nil {
		_ = os.Remove(stage)
		return "", fmt.Errorf("install binary (is the binary dir writable by this service?): %w", err)
	}

	if component == "nex-shim" {
		// No service to restart — running shims keep their old inode, new
		// container starts pick up the swapped binary automatically.
		return "installed nex-shim", nil
	}
	unit := component + ".service"
	if component == "nex-api" {
		// Restarting nex-api kills this request; defer via detached helper.
		detachRestart(unit, 2*time.Second)
		return "installed; nex-api restarting", nil
	}
	if err := restartUnit(unit); err != nil {
		return "installed but restart failed: " + err.Error(), nil
	}
	return "installed; " + unit + " restarted", nil
}

// applyPanel extracts panel.tar.gz (top-level "panel/" dir) next to the live
// panel dir, then swaps atomically-ish.
func (d *deps) applyPanel(src string) (string, error) {
	tmp, err := os.MkdirTemp(filepath.Dir(d.cfg.PanelDir), "panel-new-*")
	if err != nil {
		return "", fmt.Errorf("create staging dir: %w", err)
	}
	defer os.RemoveAll(tmp)

	if err := extractTarGz(src, tmp); err != nil {
		return "", fmt.Errorf("extract panel archive: %w", err)
	}
	newDir := filepath.Join(tmp, "panel")
	if !fileExists(filepath.Join(newDir, "index.html")) {
		return "", fmt.Errorf("panel archive missing index.html")
	}

	bak := d.cfg.PanelDir + ".bak"
	_ = os.RemoveAll(bak)
	if dirExists(d.cfg.PanelDir) {
		if err := os.Rename(d.cfg.PanelDir, bak); err != nil {
			return "", fmt.Errorf("backup panel dir: %w", err)
		}
	}
	if err := os.Rename(newDir, d.cfg.PanelDir); err != nil {
		// Try to restore the old panel dir.
		_ = os.Rename(bak, d.cfg.PanelDir)
		return "", fmt.Errorf("swap panel dir: %w", err)
	}
	return "panel updated (previous kept at " + bak + ")", nil
}

// rollbackComponent restores the .bak binary or panel.bak directory.
func (d *deps) rollbackComponent(component string) (string, error) {
	if helperAvailable() {
		if component == "panel" {
			return runApplyHelper("rollback-panel")
		}
		return runApplyHelper("rollback-binary", component)
	}
	switch component {
	case "nex-api", "nex-agent", "nex-shim":
		target, err := d.componentTarget(component)
		if err != nil {
			return "", err
		}
		bak := target + ".bak"
		if !fileExists(bak) {
			return "", fmt.Errorf("no backup for %s", component)
		}
		if err := copyFile(bak, target); err != nil {
			return "", fmt.Errorf("restore backup: %w", err)
		}
		if err := os.Chmod(target, 0o755); err != nil {
			return "", err
		}
		if component == "nex-shim" {
			return "rolled back nex-shim (running shims pick it up on next start)", nil
		}
		unit := component + ".service"
		if component == "nex-api" {
			detachRestart(unit, 2*time.Second)
			return "rollback staged; nex-api restarting", nil
		}
		if err := restartUnit(unit); err != nil {
			return "restored but restart failed: " + err.Error(), nil
		}
		return "rolled back; " + unit + " restarted", nil
	case "panel":
		bak := d.cfg.PanelDir + ".bak"
		if !dirExists(bak) {
			return "", fmt.Errorf("no panel backup")
		}
		cur := d.cfg.PanelDir + ".failed"
		_ = os.RemoveAll(cur)
		if dirExists(d.cfg.PanelDir) {
			if err := os.Rename(d.cfg.PanelDir, cur); err != nil {
				return "", fmt.Errorf("move current panel aside: %w", err)
			}
		}
		if err := os.Rename(bak, d.cfg.PanelDir); err != nil {
			_ = os.Rename(cur, d.cfg.PanelDir)
			return "", fmt.Errorf("restore panel backup: %w", err)
		}
		return "panel rolled back", nil
	}
	return "", fmt.Errorf("unknown component %q", component)
}

// ---- auto update --------------------------------------------------------------

// autoUpdateMu serializes automatic update runs (and blocks overlap with a
// second tick while a slow download is still in flight).
var autoUpdateMu sync.Mutex

// autoUpdateStatus exposes the last auto-updater run for the status endpoint.
var autoUpdateStatus struct {
	sync.Mutex
	lastCheck   time.Time
	lastResult  string
	lastVersion string
}

func setAutoStatus(result, version string) {
	autoUpdateStatus.Lock()
	defer autoUpdateStatus.Unlock()
	autoUpdateStatus.lastCheck = time.Now()
	autoUpdateStatus.lastResult = result
	autoUpdateStatus.lastVersion = version
}

func getAutoStatus() (time.Time, string, string) {
	autoUpdateStatus.Lock()
	defer autoUpdateStatus.Unlock()
	return autoUpdateStatus.lastCheck, autoUpdateStatus.lastResult, autoUpdateStatus.lastVersion
}

// startAutoUpdater launches the periodic self-update loop. Disabled via
// NEX_AUTO_UPDATE=0; interval via NEX_AUTO_UPDATE_INTERVAL (default 30m).
func (d *deps) startAutoUpdater() {
	if !d.cfg.AutoUpdate {
		return
	}
	interval := d.cfg.AutoUpdateInterval
	if interval <= 0 {
		interval = 2 * time.Minute
	}
	go func() {
		// First check shortly after boot so a fresh release is picked up
		// quickly; subsequent checks run on the configured interval.
		time.Sleep(90 * time.Second)
		for {
			d.maybeAutoUpdate()
			time.Sleep(interval)
		}
	}()
	slog.Info("auto-updater enabled", "interval", interval)
}

// maybeAutoUpdate checks the release source and applies a newer version.
// Components apply in order nex-agent → panel → nex-api (the API restarts
// last and briefly drops this process).
func (d *deps) maybeAutoUpdate() {
	if Version == "" || Version == "dev" {
		return
	}
	if !autoUpdateMu.TryLock() {
		return
	}
	defer autoUpdateMu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()

	latest, err := d.latestReleaseVersionCtx(ctx)
	if err != nil {
		slog.Debug("auto-update: no release source reachable", "err", err)
		setAutoStatus("release source unreachable", "")
		return
	}
	if releaseCompare(latest, Version) <= 0 {
		setAutoStatus("up to date", "")
		return
	}
	slog.Info("auto-update available", "current", Version, "latest", latest)

	m, err := d.manifestFor(ctx, latest)
	if err != nil {
		slog.Error("auto-update: manifest fetch failed", "version", latest, "err", err)
		setAutoStatus("manifest fetch failed: "+err.Error(), latest)
		return
	}
	// Gracefully stop game servers on the host before touching binaries;
	// they are restarted by the boot hook after nex-api comes back (or
	// inline below if the sequence fails before that).
	drained := false
	apiWillRestart := false
	defer func() {
		if drained && !apiWillRestart {
			d.restorePendingServers()
		}
	}()
	for _, id := range []string{"nex-agent", "nex-shim", "panel", "nex-api"} {
		if _, ok := m.Files[id]; !ok {
			continue
		}
		if !drained && (id == "nex-agent" || id == "nex-api") {
			d.drainServersForUpdate()
			drained = true
		}
		res, err := d.applyComponent(ctx, id, latest)
		if err != nil {
			slog.Error("auto-update: component failed", "component", id, "version", latest, "err", err)
			setAutoStatus("failed on "+id+": "+err.Error(), latest)
			return
		}
		slog.Info("auto-update: applied", "component", id, "version", latest, "result", res)
		if id == "nex-api" {
			apiWillRestart = true
			// Safety net in case the restart itself fails.
			d.schedulePendingRestore(60 * time.Second)
		}
		if id != "nex-api" {
			// Let the restarted unit settle before touching the next one.
			select {
			case <-ctx.Done():
				return
			case <-time.After(3 * time.Second):
			}
		}
	}
	setAutoStatus("updated to "+latest, latest)
}

// ---- helpers -----------------------------------------------------------------

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func extractTarGz(src, dst string) error {
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		// Prevent path traversal in archive entries.
		name := filepath.Clean(hdr.Name)
		if strings.HasPrefix(name, "..") || filepath.IsAbs(name) {
			return fmt.Errorf("unsafe path in archive: %s", hdr.Name)
		}
		target := filepath.Join(dst, name)
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(hdr.Mode)&0o777)
			if err != nil {
				return err
			}
			if _, err := io.Copy(out, tr); err != nil {
				out.Close()
				return err
			}
			out.Close()
		}
	}
}

// restartUnit restarts a systemd unit via passwordless sudo.
func restartUnit(unit string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "sudo", "-n", "/bin/systemctl", "restart", unit)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("systemctl restart %s: %v (%s)", unit, err, strings.TrimSpace(string(out)))
	}
	return nil
}

// detachRestart schedules a unit restart after a delay in a detached
// session, so it survives the nex-api shutdown it triggers.
func detachRestart(unit string, delay time.Duration) {
	// No Setsid: the helper only needs to survive until systemctl hands the
	// restart job to PID1 (milliseconds); the job then completes regardless.
	cmd := exec.Command("sh", "-c",
		fmt.Sprintf("sleep %d; sudo -n /bin/systemctl restart %s.service >/dev/null 2>&1", int(delay.Seconds()), unit))
	cmd.Stdin = nil
	cmd.Stdout = nil
	cmd.Stderr = nil
	_ = cmd.Start()
}
