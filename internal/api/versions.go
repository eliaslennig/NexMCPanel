package api

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/auth"
)

// versionHTTP fetches upstream version catalogs. Short timeout: this is a
// panel convenience endpoint, failures degrade to an empty list + error.
var versionHTTP = &http.Client{Timeout: 12 * time.Second}

// versionCache avoids hammering upstream APIs when the create dialog re-opens.
var versionCache sync.Map // game -> cacheEntry

type cacheEntry struct {
	versions []string
	at       time.Time
}

const versionCacheTTL = 10 * time.Minute

// handleTemplateVersions returns the list of installable versions for a
// template's game, newest first. Sources: Mojang manifest, PaperMC Fill API,
// PurpurMC API, Fabric meta, project Maven metadata, GitHub releases.
func (d *deps) handleTemplateVersions(w http.ResponseWriter, r *http.Request) {
	if auth.FromContext(r.Context()) == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	id := PathID(r, "id")
	var game string
	err := d.pool.QueryRow(r.Context(), `SELECT game FROM templates WHERE id=$1`, id).Scan(&game)
	if err != nil {
		WriteError(w, http.StatusNotFound, "template not found")
		return
	}

	if e, ok := versionCache.Load(game); ok {
		if ce := e.(cacheEntry); time.Since(ce.at) < versionCacheTTL {
			WriteJSON(w, http.StatusOK, map[string]any{"data": ce.versions})
			return
		}
	}

	versions, err := fetchVersionsForGame(r.Context(), game)
	if err != nil {
		WriteError(w, http.StatusBadGateway, "could not fetch versions upstream: "+err.Error())
		return
	}
	versionCache.Store(game, cacheEntry{versions: versions, at: time.Now()})
	WriteJSON(w, http.StatusOK, map[string]any{"data": versions})
}

func fetchVersionsForGame(ctx context.Context, game string) ([]string, error) {
	switch game {
	case "minecraft_java", "spigot", "quilt":
		return mojangVersions(ctx)
	case "paper", "folia", "velocity", "waterfall", "travertine":
		return paperMCVersions(ctx, game)
	case "purpur":
		return purpurVersions(ctx)
	case "fabric":
		return fabricVersions(ctx)
	case "forge":
		return forgeMCVersions(ctx)
	case "neoforge":
		return neoforgeVersions(ctx)
	case "bungeecord":
		return bungeeVersions(ctx)
	default:
		return []string{"latest"}, nil
	}
}

// ---- upstream fetchers -------------------------------------------------------

func fetchText(ctx context.Context, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := versionHTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: HTTP %d", url, resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 16<<20))
}

func mojangVersions(ctx context.Context) ([]string, error) {
	body, err := fetchText(ctx, "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")
	if err != nil {
		return nil, err
	}
	var m struct {
		Versions []struct {
			ID   string `json:"id"`
			Type string `json:"type"`
		} `json:"versions"`
	}
	if err := json.Unmarshal(body, &m); err != nil {
		return nil, err
	}
	out := make([]string, 0, len(m.Versions))
	for _, v := range m.Versions {
		// Snapshots/RCs stay installable via manual entry but are kept out of
		// the picker list, which is already ~700 release entries long.
		if v.Type == "snapshot" {
			continue
		}
		out = append(out, v.ID)
	}
	return out, nil
}

func paperMCVersions(ctx context.Context, project string) ([]string, error) {
	body, err := fetchText(ctx, "https://fill.papermc.io/v3/projects/"+project)
	if err != nil {
		return nil, err
	}
	var pv struct {
		Versions map[string][]string `json:"versions"`
	}
	if err := json.Unmarshal(body, &pv); err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	out := []string{}
	for _, vs := range pv.Versions {
		for _, v := range vs {
			if !seen[v] {
				seen[v] = true
				out = append(out, v)
			}
		}
	}
	sortVersionsDesc(out)
	return out, nil
}

func purpurVersions(ctx context.Context) ([]string, error) {
	body, err := fetchText(ctx, "https://api.purpurmc.org/v2/purpur")
	if err != nil {
		return nil, err
	}
	var pv struct {
		Versions struct {
			Latest    string   `json:"latest"`
			Supported []string `json:"supported"`
		} `json:"versions"`
	}
	if err := json.Unmarshal(body, &pv); err != nil {
		return nil, err
	}
	out := append([]string{}, pv.Versions.Supported...)
	if pv.Versions.Latest != "" && !containsStr(out, pv.Versions.Latest) {
		out = append([]string{pv.Versions.Latest}, out...)
	}
	sortVersionsDesc(out)
	return out, nil
}

func fabricVersions(ctx context.Context) ([]string, error) {
	body, err := fetchText(ctx, "https://meta.fabricmc.net/v2/versions/game")
	if err != nil {
		return nil, err
	}
	var games []struct {
		Version string `json:"version"`
		Stable  bool   `json:"stable"`
	}
	if err := json.Unmarshal(body, &games); err != nil {
		return nil, err
	}
	out := []string{}
	for _, g := range games {
		if g.Stable && !strings.Contains(g.Version, "_") {
			out = append(out, g.Version)
		}
	}
	return out, nil
}

func mavenVersionsList(ctx context.Context, metaURL string) ([]string, error) {
	body, err := fetchText(ctx, metaURL)
	if err != nil {
		return nil, err
	}
	var meta struct {
		Versioning struct {
			Versions struct {
				Version []string `xml:"version"`
			} `xml:"versions"`
		} `xml:"versioning"`
	}
	if err := xml.Unmarshal(body, &meta); err != nil {
		return nil, err
	}
	return meta.Versioning.Versions.Version, nil
}

// forgeMCVersions derives the Minecraft versions that have Forge builds.
func forgeMCVersions(ctx context.Context) ([]string, error) {
	versions, err := mavenVersionsList(ctx, "https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml")
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	out := []string{}
	for _, v := range versions {
		mc := strings.SplitN(v, "-", 2)[0]
		if mc != "" && !seen[mc] {
			seen[mc] = true
			out = append(out, mc)
		}
	}
	sortVersionsDesc(out)
	return out, nil
}

func neoforgeVersions(ctx context.Context) ([]string, error) {
	versions, err := mavenVersionsList(ctx, "https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml")
	if err != nil {
		return nil, err
	}
	// Newest first.
	out := append([]string{}, versions...)
	sort.Slice(out, func(i, j int) bool { return compareVer(out[i], out[j]) > 0 })
	return out, nil
}

func bungeeVersions(ctx context.Context) ([]string, error) {
	body, err := fetchText(ctx, "https://api.github.com/repos/SpigotMC/BungeeCord/releases?per_page=100")
	if err != nil {
		return nil, err
	}
	var rels []struct {
		TagName string `json:"tag_name"`
	}
	if err := json.Unmarshal(body, &rels); err != nil {
		return nil, err
	}
	out := []string{}
	for _, r := range rels {
		v := strings.TrimPrefix(r.TagName, "build/")
		out = append(out, v)
	}
	sort.Slice(out, func(i, j int) bool {
		return bungeeNum(out[i]) > bungeeNum(out[j])
	})
	return out, nil
}

func bungeeNum(v string) int {
	v = strings.TrimPrefix(strings.ToLower(v), "b")
	n, _ := strconv.Atoi(v)
	return n
}

// ---- helpers -----------------------------------------------------------------

func sortVersionsDesc(vs []string) {
	sort.Slice(vs, func(i, j int) bool { return compareVer(vs[i], vs[j]) > 0 })
}

// compareVer compares dotted numeric versions. Non-numeric parts (like "rc",
// "pre") sort below numeric ones so "1.21.4" > "1.21.4-rc1".
func compareVer(a, b string) int {
	pa := strings.FieldsFunc(a, func(r rune) bool { return r == '.' || r == '-' })
	pb := strings.FieldsFunc(b, func(r rune) bool { return r == '.' || r == '-' })
	for i := 0; i < len(pa) || i < len(pb); i++ {
		x, y := 0, 0
		if i < len(pa) {
			if n, err := strconv.Atoi(pa[i]); err == nil {
				x = n
			} else {
				x = -1
			}
		}
		if i < len(pb) {
			if n, err := strconv.Atoi(pb[i]); err == nil {
				y = n
			} else {
				y = -1
			}
		}
		if x != y {
			return x - y
		}
	}
	return 0
}

func containsStr(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
