package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/internal/audit"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// Modrinth integration: proxy search/version lookups and install plugin/mod
// files directly onto a server's node through the agent FS channel.

const modrinthAPI = "https://api.modrinth.com/v2"

var modrinthClient = &http.Client{Timeout: 30 * time.Second}

// modrinthProfile maps a server game to the Modrinth project type, acceptable
// loaders and the target directory inside the server folder.
type modrinthProfile struct {
	ProjectType string
	Loaders     []string
	Dir         string
}

func profileForGame(game string) (modrinthProfile, bool) {
	switch game {
	case "paper", "purpur", "folia":
		return modrinthProfile{"plugin", []string{"paper", "purpur", "folia", "spigot", "bukkit"}, "plugins"}, true
	case "spigot":
		return modrinthProfile{"plugin", []string{"spigot", "bukkit"}, "plugins"}, true
	case "fabric":
		return modrinthProfile{"mod", []string{"fabric"}, "mods"}, true
	case "forge":
		return modrinthProfile{"mod", []string{"forge"}, "mods"}, true
	case "neoforge":
		return modrinthProfile{"mod", []string{"neoforge", "forge"}, "mods"}, true
	case "quilt":
		return modrinthProfile{"mod", []string{"quilt"}, "mods"}, true
	case "velocity":
		return modrinthProfile{"plugin", []string{"velocity"}, "plugins"}, true
	case "waterfall":
		return modrinthProfile{"plugin", []string{"waterfall"}, "plugins"}, true
	case "bungeecord", "travertine":
		return modrinthProfile{"plugin", []string{"bungeecord"}, "plugins"}, true
	default:
		// vanilla java and bedrock have no plugin/mod ecosystem here
		return modrinthProfile{}, false
	}
}

func modrinthGet(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, modrinthAPI+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "NexMCPanel/1.0 (+https://nex.local)")
	resp, err := modrinthClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("modrinth %s: %s", resp.Status, strings.TrimSpace(string(b)))
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// handleModrinthSearch proxies Modrinth project search, pre-filtered by the
// server's game type (plugin vs mod, loaders).
func (d *deps) handleModrinthSearch(w http.ResponseWriter, r *http.Request) {
	game := r.URL.Query().Get("game")
	prof, ok := profileForGame(game)
	if !ok {
		WriteError(w, http.StatusBadRequest, "this server type does not support plugins/mods")
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	limit := 24
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}

	facets := [][]string{{"project_type:" + prof.ProjectType}}
	// Filter versions implicitly later; for search we only scope the project type.
	params := url.Values{
		"limit":  {strconv.Itoa(limit)},
		"facets": {mustJSON(facets)},
		"index":  {"relevance"},
	}
	if q != "" {
		params.Set("query", q)
	}

	var res struct {
		Hits []struct {
			ProjectID   string   `json:"project_id"`
			Title       string   `json:"title"`
			Description string   `json:"description"`
			IconURL     string   `json:"icon_url"`
			Categories  []string `json:"categories"`
			Downloads   int64    `json:"downloads"`
			Author      string   `json:"author"`
			Slug        string   `json:"slug"`
		} `json:"hits"`
	}
	if err := modrinthGet(r.Context(), "/search?"+params.Encode(), &res); err != nil {
		slog.Warn("modrinth search failed", "err", err)
		WriteError(w, http.StatusBadGateway, "modrinth search failed: "+err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": res.Hits})
}

// handleModrinthVersions lists installable versions of a project, filtered by
// the server's Minecraft version and compatible loaders.
func (d *deps) handleModrinthVersions(w http.ResponseWriter, r *http.Request) {
	game := r.URL.Query().Get("game")
	prof, ok := profileForGame(game)
	if !ok {
		WriteError(w, http.StatusBadRequest, "this server type does not support plugins/mods")
		return
	}
	projectID := strings.TrimSpace(r.URL.Query().Get("project_id"))
	if projectID == "" {
		WriteError(w, http.StatusBadRequest, "project_id required")
		return
	}
	mcVersion := strings.TrimSpace(r.URL.Query().Get("mc_version"))

	params := url.Values{}
	if mcVersion != "" && mcVersion != "latest" {
		params.Set("game_versions", mustJSON([]string{mcVersion}))
	}
	params.Set("loaders", mustJSON(prof.Loaders))

	var versions []struct {
		ID           string   `json:"id"`
		Name         string   `json:"name"`
		VersionNumber string  `json:"version_number"`
		GameVersions []string `json:"game_versions"`
		Loaders      []string `json:"loaders"`
		DatePublished string  `json:"date_published"`
		Files        []struct {
			Filename string `json:"filename"`
			Size     int64  `json:"size"`
			Primary  bool   `json:"primary"`
			URL      string `json:"url"`
		} `json:"files"`
	}
	if err := modrinthGet(r.Context(), "/project/"+url.PathEscape(projectID)+"/version?"+params.Encode(), &versions); err != nil {
		slog.Warn("modrinth versions failed", "project", projectID, "err", err)
		WriteError(w, http.StatusBadGateway, "modrinth versions failed: "+err.Error())
		return
	}

	out := make([]map[string]any, 0, len(versions))
	for _, v := range versions {
		var file *struct {
			Filename string `json:"filename"`
			Size     int64  `json:"size"`
			Primary  bool   `json:"primary"`
			URL      string `json:"url"`
		}
		for i := range v.Files {
			if v.Files[i].Primary || file == nil {
				file = &v.Files[i]
				if v.Files[i].Primary {
					break
				}
			}
		}
		if file == nil || !strings.HasSuffix(strings.ToLower(file.Filename), ".jar") {
			continue
		}
		out = append(out, map[string]any{
			"id": v.ID, "name": v.Name, "version_number": v.VersionNumber,
			"game_versions": v.GameVersions, "loaders": v.Loaders,
			"date_published": v.DatePublished,
			"filename":       file.Filename, "size": file.Size,
		})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

// handleModrinthInstall downloads a Modrinth version's primary jar and writes
// it into the server's plugins/ or mods/ directory via the node agent.
func (d *deps) handleModrinthInstall(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "files")
	if !ok {
		return
	}
	prof, ok := profileForGame(s.Game)
	if !ok {
		WriteError(w, http.StatusBadRequest, "this server type does not support plugins/mods")
		return
	}
	var req struct {
		VersionID string `json:"version_id"`
	}
	if err := DecodeJSON(r, &req); err != nil || strings.TrimSpace(req.VersionID) == "" {
		WriteError(w, http.StatusBadRequest, "version_id required")
		return
	}
	if s.NodeID == "" || !d.hub.IsOnline(s.NodeID) {
		WriteError(w, http.StatusConflict, "node agent is not connected")
		return
	}

	// Fetch version metadata to get the file URL.
	var v struct {
		Files []struct {
			Filename string `json:"filename"`
			Primary  bool   `json:"primary"`
			URL      string `json:"url"`
		} `json:"files"`
	}
	if err := modrinthGet(r.Context(), "/version/"+url.PathEscape(req.VersionID), &v); err != nil {
		WriteError(w, http.StatusBadGateway, "modrinth version lookup failed: "+err.Error())
		return
	}
	var fileURL, filename string
	for _, f := range v.Files {
		if f.Primary {
			fileURL, filename = f.URL, f.Filename
			break
		}
		if fileURL == "" {
			fileURL, filename = f.URL, f.Filename
		}
	}
	if fileURL == "" {
		WriteError(w, http.StatusBadGateway, "modrinth version has no downloadable file")
		return
	}
	filename = sanitizeFilename(filename)
	if filename == "" {
		WriteError(w, http.StatusBadGateway, "invalid filename from modrinth")
		return
	}

	// Download the jar (streaming, capped).
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, fileURL, nil)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "bad download url")
		return
	}
	httpReq.Header.Set("User-Agent", "NexMCPanel/1.0 (+https://nex.local)")
	resp, err := modrinthClient.Do(httpReq)
	if err != nil {
		WriteError(w, http.StatusBadGateway, "download failed: "+err.Error())
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		WriteError(w, http.StatusBadGateway, fmt.Sprintf("download failed: HTTP %d", resp.StatusCode))
		return
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 256<<20))
	if err != nil {
		WriteError(w, http.StatusBadGateway, "download failed: "+err.Error())
		return
	}

	// Ensure target dir exists, then write the file.
	dir := prof.Dir
	mkdirReq := &agentprotocol.FSRequest{
		ID: fmt.Sprintf("fs-%d", time.Now().UnixNano()), ServerID: s.ID,
		Op: "mkdir", Path: dir,
	}
	_, _ = d.hub.FSRequest(r.Context(), s.NodeID, mkdirReq, 15*time.Second)

	relPath := dir + "/" + filename
	writeReq := &agentprotocol.FSRequest{
		ID: fmt.Sprintf("fs-%d", time.Now().UnixNano()), ServerID: s.ID,
		Op: "write", Path: relPath,
		Content: base64.StdEncoding.EncodeToString(data),
	}
	res, err := d.hub.FSRequest(r.Context(), s.NodeID, writeReq, 120*time.Second)
	if err != nil {
		WriteError(w, http.StatusBadGateway, "install failed: "+err.Error())
		return
	}
	if !res.OK {
		WriteError(w, http.StatusBadRequest, res.Error)
		return
	}
	audit.Record(r.Context(), d.pool, r, auth.FromContext(r.Context()).UserID,
		"plugin.install", "server", s.ID,
		map[string]any{"file": relPath, "size": len(data)})
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "path": relPath, "size": len(data)})
}

func sanitizeFilename(name string) string {
	name = strings.TrimSpace(name)
	if name == "" || strings.ContainsAny(name, `/\\`) || strings.Contains(name, "..") {
		return ""
	}
	return name
}
