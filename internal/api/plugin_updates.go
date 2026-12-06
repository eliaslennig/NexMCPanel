package api

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// Plugin/mod update checking against Modrinth. Tracked installs live in
// server_plugins (written on panel installs); each entry stores the project
// it came from so newer compatible versions can be found and applied.

type pluginUpdate struct {
	Filename            string `json:"filename"`
	Dir                 string `json:"dir"`
	ProjectID           string `json:"project_id"`
	CurrentVersion      string `json:"current_version"`
	LatestVersionID     string `json:"latest_version_id"`
	LatestVersionNumber string `json:"latest_version_number"`
	LatestFilename      string `json:"latest_filename"`
}

// modrinthVersion is the subset of a Modrinth version we need.
type modrinthVersion struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	VersionNumber string   `json:"version_number"`
	GameVersions  []string `json:"game_versions"`
	Loaders       []string `json:"loaders"`
	Files         []struct {
		Filename string `json:"filename"`
		Size     int64  `json:"size"`
		Primary  bool   `json:"primary"`
		URL      string `json:"url"`
	} `json:"files"`
}

// fetchModrinthVersion gets full metadata for one version id.
func fetchModrinthVersion(ctx context.Context, versionID string) (*modrinthVersion, error) {
	var v modrinthVersion
	if err := modrinthGet(ctx, "/version/"+url.PathEscape(versionID), &v); err != nil {
		return nil, err
	}
	return &v, nil
}

// latestModrinthVersion returns the newest version of a project compatible
// with the given MC version and loaders (Modrinth returns newest first).
func latestModrinthVersion(ctx context.Context, projectID, mcVersion string, prof modrinthProfile) (*modrinthVersion, error) {
	params := url.Values{}
	if mcVersion != "" && mcVersion != "latest" {
		params.Set("game_versions", mustJSON([]string{mcVersion}))
	}
	params.Set("loaders", mustJSON(prof.Loaders))
	var versions []modrinthVersion
	if err := modrinthGet(ctx, "/project/"+url.PathEscape(projectID)+"/version?"+params.Encode(), &versions); err != nil {
		return nil, err
	}
	for i := range versions {
		if primaryFile(&versions[i]) != nil {
			return &versions[i], nil
		}
	}
	if len(versions) > 0 {
		return &versions[0], nil
	}
	return nil, fmt.Errorf("no compatible versions")
}

func primaryFile(v *modrinthVersion) *struct {
	Filename string `json:"filename"`
	Size     int64  `json:"size"`
	Primary  bool   `json:"primary"`
	URL      string `json:"url"`
} {
	var fallback *struct {
		Filename string `json:"filename"`
		Size     int64  `json:"size"`
		Primary  bool   `json:"primary"`
		URL      string `json:"url"`
	}
	for i := range v.Files {
		f := &v.Files[i]
		if f.Primary {
			return f
		}
		if fallback == nil {
			fallback = f
		}
	}
	return fallback
}

// checkPluginUpdates compares tracked plugins against Modrinth.
func (d *deps) checkPluginUpdates(ctx context.Context, serverID string) ([]pluginUpdate, error) {
	var game, version string
	if err := d.pool.QueryRow(ctx,
		`SELECT game, version FROM servers WHERE id=$1`, serverID).Scan(&game, &version); err != nil {
		return nil, err
	}
	prof, ok := profileForGame(game)
	if !ok {
		return []pluginUpdate{}, nil
	}
	rows, err := d.pool.Query(ctx, `
		SELECT filename, dir, project_id, version_number
		FROM server_plugins WHERE server_id=$1 AND project_id <> ''`, serverID)
	if err != nil {
		return nil, err
	}
	type tracked struct{ filename, dir, projectID, versionNumber string }
	var items []tracked
	for rows.Next() {
		var t tracked
		if err := rows.Scan(&t.filename, &t.dir, &t.projectID, &t.versionNumber); err == nil {
			items = append(items, t)
		}
	}
	rows.Close()

	var out []pluginUpdate
	for _, it := range items {
		latest, err := latestModrinthVersion(ctx, it.projectID, version, prof)
		if err != nil {
			slog.Debug("plugin update check failed", "project", it.projectID, "err", err)
			continue
		}
		f := primaryFile(latest)
		if f == nil || !strings.HasSuffix(strings.ToLower(f.Filename), ".jar") {
			continue
		}
		if latest.VersionNumber != "" && latest.VersionNumber == it.versionNumber {
			continue
		}
		out = append(out, pluginUpdate{
			Filename: it.filename, Dir: it.dir, ProjectID: it.projectID,
			CurrentVersion:      it.versionNumber,
			LatestVersionID:     latest.ID,
			LatestVersionNumber: latest.VersionNumber,
			LatestFilename:      f.Filename,
		})
	}
	return out, nil
}

// applyPluginUpdate downloads a newer version and replaces the tracked file.
func (d *deps) applyPluginUpdate(ctx context.Context, serverID, filename, versionID string) error {
	var game string
	var nodeID string
	if err := d.pool.QueryRow(ctx,
		`SELECT game, COALESCE(node_id::text,'') FROM servers WHERE id=$1`, serverID).Scan(&game, &nodeID); err != nil {
		return err
	}
	prof, ok := profileForGame(game)
	if !ok {
		return fmt.Errorf("unsupported game")
	}
	var dir, projectID, oldVersion string
	if err := d.pool.QueryRow(ctx,
		`SELECT dir, project_id, version_number FROM server_plugins WHERE server_id=$1 AND filename=$2`,
		serverID, filename).Scan(&dir, &projectID, &oldVersion); err != nil {
		return fmt.Errorf("plugin not tracked")
	}
	if dir == "" {
		dir = prof.Dir
	}
	if nodeID == "" || !d.hub.IsOnline(nodeID) {
		return fmt.Errorf("node agent is not connected")
	}

	v, err := fetchModrinthVersion(ctx, versionID)
	if err != nil {
		return err
	}
	f := primaryFile(v)
	if f == nil || !strings.HasSuffix(strings.ToLower(f.Filename), ".jar") {
		return fmt.Errorf("no jar file in version")
	}
	newName := sanitizeFilename(f.Filename)
	if newName == "" {
		return fmt.Errorf("invalid filename")
	}

	data, err := d.downloadModrinthFile(ctx, f.URL)
	if err != nil {
		return err
	}

	// Ensure dir exists, write new jar.
	mkdirReq := &agentprotocol.FSRequest{
		ID: fmt.Sprintf("fs-%d", time.Now().UnixNano()), ServerID: serverID,
		Op: "mkdir", Path: dir,
	}
	_, _ = d.hub.FSRequest(ctx, nodeID, mkdirReq, 15*time.Second)

	relPath := dir + "/" + newName
	writeReq := &agentprotocol.FSRequest{
		ID: fmt.Sprintf("fs-%d", time.Now().UnixNano()), ServerID: serverID,
		Op: "write", Path: relPath,
		Content: base64.StdEncoding.EncodeToString(data),
	}
	res, err := d.hub.FSRequest(ctx, nodeID, writeReq, 120*time.Second)
	if err != nil {
		return err
	}
	if !res.OK {
		return fmt.Errorf(res.Error)
	}

	// If the jar was renamed, remove the old file so both don't load.
	if newName != filename {
		delReq := &agentprotocol.FSRequest{
			ID: fmt.Sprintf("fs-%d", time.Now().UnixNano()), ServerID: serverID,
			Op: "delete", Path: dir + "/" + filename,
		}
		_, _ = d.hub.FSRequest(ctx, nodeID, delReq, 30*time.Second)
	}

	_, err = d.pool.Exec(ctx, `
		UPDATE server_plugins
		SET filename=$3, version_id=$4, version_number=$5, installed_at=now()
		WHERE server_id=$1 AND filename=$2`,
		serverID, filename, newName, versionID, v.VersionNumber)
	if err != nil {
		// Filename changed → row key changed; re-key it.
		_, _ = d.pool.Exec(ctx, `DELETE FROM server_plugins WHERE server_id=$1 AND filename=$2`, serverID, filename)
		_, _ = d.pool.Exec(ctx, `
			INSERT INTO server_plugins(server_id, filename, dir, project_id, version_id, version_number)
			VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (server_id, filename) DO UPDATE
			SET dir=$3, project_id=$4, version_id=$5, version_number=$6, installed_at=now()`,
			serverID, newName, dir, projectID, versionID, v.VersionNumber)
	}
	_ = oldVersion
	return nil
}

// downloadModrinthFile fetches a file URL with a size cap.
func (d *deps) downloadModrinthFile(ctx context.Context, fileURL string) ([]byte, error) {
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, fileURL, nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "NexMCPanel/1.0 (+https://nex.local)")
	resp, err := modrinthClient.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("download failed: HTTP %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 256<<20))
}

// trackPluginInstall records a panel-installed jar so updates can be checked.
func (d *deps) trackPluginInstall(serverID, filename, dir, projectID, versionID, versionNumber string) {
	if filename == "" {
		return
	}
	_, _ = d.pool.Exec(context.Background(), `
		INSERT INTO server_plugins(server_id, filename, dir, project_id, version_id, version_number)
		VALUES ($1,$2,$3,$4,$5,$6)
		ON CONFLICT (server_id, filename) DO UPDATE
		SET dir=$3, project_id=$4, version_id=$5, version_number=$6, installed_at=now()`,
		serverID, filename, dir, projectID, versionID, versionNumber)
}

// handlePluginUpdates lists available updates for tracked plugins/mods.
func (d *deps) handlePluginUpdates(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "files")
	if !ok {
		return
	}
	updates, err := d.checkPluginUpdates(r.Context(), s.ID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if updates == nil {
		updates = []pluginUpdate{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": updates})
}

// handlePluginUpdate applies updates: {"filename": "x.jar"} for one or
// {"all": true} for every outdated tracked plugin.
func (d *deps) handlePluginUpdate(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "files")
	if !ok {
		return
	}
	var req struct {
		Filename string `json:"filename"`
		All      bool   `json:"all"`
	}
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, "invalid body")
		return
	}

	var targets []pluginUpdate
	if req.All {
		updates, err := d.checkPluginUpdates(r.Context(), s.ID)
		if err != nil {
			WriteError(w, http.StatusBadGateway, "update check failed: "+err.Error())
			return
		}
		targets = updates
	} else {
		filename := sanitizeFilename(strings.TrimSpace(req.Filename))
		if filename == "" {
			WriteError(w, http.StatusBadRequest, "filename required")
			return
		}
		var versionID string
		if err := d.pool.QueryRow(r.Context(), `
			SELECT version_id FROM server_plugins WHERE server_id=$1 AND filename=$2`,
			s.ID, filename).Scan(&versionID); err != nil || versionID == "" {
			WriteError(w, http.StatusBadRequest, "plugin not tracked or no update info")
			return
		}
		// Find the latest version id for this project.
		updates, err := d.checkPluginUpdates(r.Context(), s.ID)
		if err != nil {
			WriteError(w, http.StatusBadGateway, "update check failed: "+err.Error())
			return
		}
		for _, u := range updates {
			if u.Filename == filename {
				targets = append(targets, u)
			}
		}
		if len(targets) == 0 {
			WriteError(w, http.StatusConflict, "no update available for this plugin")
			return
		}
	}

	var done []string
	var failed []map[string]string
	for _, u := range targets {
		if err := d.applyPluginUpdate(r.Context(), s.ID, u.Filename, u.LatestVersionID); err != nil {
			failed = append(failed, map[string]string{"filename": u.Filename, "error": err.Error()})
			continue
		}
		done = append(done, u.Filename)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"updated": done, "failed": failed})
}
