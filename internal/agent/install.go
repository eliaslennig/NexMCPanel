package agent

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/files"
	"github.com/eliaslennig/NexMCPanel/internal/runtime"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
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
// drv is the node's container runtime, used by steps that must execute
// code inside a throwaway container (installer jars).
func runInstallSteps(ctx context.Context, drv runtime.Driver, dir string, steps []agentprotocol.InstallStep, env map[string]string, progress func(int, string)) error {
	if len(steps) == 0 {
		return fmt.Errorf("template defines no install steps")
	}
	for i, step := range steps {
		pct := 5 + (i*90)/len(steps)
		progress(pct, fmt.Sprintf("step %d/%d: %s", i+1, len(steps), step.Type))
		step = expandStepEnv(step, env)
		if err := runStep(ctx, drv, dir, step, env); err != nil {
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
	step.Image = expand(step.Image)
	step.Jar = expand(step.Jar)
	for i := range step.Args {
		step.Args[i] = expand(step.Args[i])
	}
	return step
}

func runStep(ctx context.Context, drv runtime.Driver, dir string, step agentprotocol.InstallStep, env map[string]string) error {
	switch step.Type {
	case "minecraft_java":
		return installMinecraftJava(ctx, dir, step.Version)
	case "paper", "folia", "velocity", "waterfall", "travertine":
		return installPaperMC(ctx, dir, step.Type, step.Version)
	case "purpur":
		return installPurpur(ctx, dir, step.Version)
	case "fabric":
		return installFabric(ctx, dir, step.Version)
	case "forge":
		return installMavenInstaller(ctx, drv, dir, "forge", "https://maven.minecraftforge.net/net/minecraftforge/forge", "--installServer", step.Version)
	case "neoforge":
		return installMavenInstaller(ctx, drv, dir, "neoforge", "https://maven.neoforged.net/releases/net/neoforged/neoforge", "--install-server", step.Version)
	case "spigot":
		return installSpigot(ctx, drv, dir, step.Version)
	case "quilt":
		return installQuilt(ctx, drv, dir, step.Version)
	case "bungeecord":
		return installBungeeCord(ctx, dir, step.Version)
	case "java_container", "docker_java": // docker_java kept for template compat
		return runJavaContainer(ctx, drv, dir, step.Image, step.Jar, step.Args)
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

// ---- flavored Minecraft servers ----------------------------------------------

// resolvePaperMC resolves the latest (or requested) build of a PaperMC-hosted
// project (paper, velocity, ...) to a direct jar download URL.
func resolvePaperMC(ctx context.Context, project, version string) (string, error) {
	base := "https://fill.papermc.io/v3/projects/" + project

	// Version groups: {"versions": {"1.21": ["1.21","1.21.1",...], ...}}
	body, err := fetchJSON(ctx, base)
	if err != nil {
		return "", fmt.Errorf("fetch %s project info: %w", project, err)
	}
	var pv struct {
		Versions map[string][]string `json:"versions"`
	}
	if err := json.Unmarshal(body, &pv); err != nil {
		return "", fmt.Errorf("parse %s versions: %w", project, err)
	}
	if len(pv.Versions) == 0 {
		return "", fmt.Errorf("%s project returned no versions", project)
	}

	// Pick the target MC version. Lists are newest-first; prefer the first
	// non-prerelease entry (no '-' suffix like -rc3/-pre4).
	target := version
	if target == "" || target == "latest" {
		groups := make([]string, 0, len(pv.Versions))
		for g := range pv.Versions {
			groups = append(groups, g)
		}
		sortVersionsDesc(groups)
		vs := pv.Versions[groups[0]]
		target = vs[0]
		for _, v := range vs {
			if !strings.Contains(v, "-") {
				target = v
				break
			}
		}
	} else {
		// Exact match across groups.
		found := false
		for _, vs := range pv.Versions {
			for _, v := range vs {
				if v == target {
					found = true
				}
			}
		}
		if !found {
			return "", fmt.Errorf("%s version %q not found", project, target)
		}
	}

	// Latest build for that version.
	bbody, err := fetchJSON(ctx, base+"/versions/"+target+"/builds")
	if err != nil {
		return "", fmt.Errorf("fetch %s builds: %w", project, err)
	}
	var builds []struct {
		ID        int    `json:"id"`
		Channel   string `json:"channel"`
		Downloads map[string]struct {
			Name string `json:"name"`
			URL  string `json:"url"`
		} `json:"downloads"`
	}
	if err := json.Unmarshal(bbody, &builds); err != nil {
		return "", fmt.Errorf("parse %s builds: %w", project, err)
	}
	if len(builds) == 0 {
		return "", fmt.Errorf("no %s builds for %s", project, target)
	}
	// Prefer the newest STABLE build; fall back to newest overall.
	best := builds[0]
	for _, b := range builds[1:] {
		if b.Channel == "STABLE" && (best.Channel != "STABLE" || b.ID > best.ID) {
			best = b
		} else if best.Channel == b.Channel && b.ID > best.ID {
			best = b
		}
	}
	for key, dl := range best.Downloads {
		if strings.Contains(key, "server") && dl.URL != "" {
			if err := validateDownloadURL(dl.URL); err != nil {
				return "", err
			}
			return dl.URL, nil
		}
	}
	// Fallback: first available download.
	for _, dl := range best.Downloads {
		if dl.URL != "" {
			if err := validateDownloadURL(dl.URL); err != nil {
				return "", err
			}
			return dl.URL, nil
		}
	}
	return "", fmt.Errorf("no downloadable artifact in latest %s build", project)
}

func installPaperMC(ctx context.Context, dir, project, version string) error {
	jarURL, err := resolvePaperMC(ctx, project, version)
	if err != nil {
		return err
	}
	return downloadTo(ctx, jarURL, filepath.Join(dir, project+".jar"), maxDownloadBytes)
}

// installPurpur resolves and downloads the latest PurpurMC build.
func installPurpur(ctx context.Context, dir, version string) error {
	target := version
	if target == "" || target == "latest" {
		body, err := fetchJSON(ctx, "https://api.purpurmc.org/v2/purpur")
		if err != nil {
			return fmt.Errorf("fetch purpur versions: %w", err)
		}
		var pv struct {
			Versions struct {
				Latest    string   `json:"latest"`
				Supported []string `json:"supported"`
			} `json:"versions"`
		}
		if err := json.Unmarshal(body, &pv); err != nil {
			return fmt.Errorf("parse purpur versions: %w", err)
		}
		target = pv.Versions.Latest
		if target == "" && len(pv.Versions.Supported) > 0 {
			target = pv.Versions.Supported[0]
		}
		if target == "" {
			return fmt.Errorf("purpur API returned no versions")
		}
	}
	rawURL := "https://api.purpurmc.org/v2/purpur/" + target + "/latest/download"
	if err := validateDownloadURL(rawURL); err != nil {
		return err
	}
	return downloadTo(ctx, rawURL, filepath.Join(dir, "purpur.jar"), maxDownloadBytes)
}

// installFabric resolves the latest stable Fabric loader for a Minecraft
// version and downloads the server launcher jar.
func installFabric(ctx context.Context, dir, version string) error {
	// Pick MC version.
	mc := version
	if mc == "" || mc == "latest" {
		body, err := fetchJSON(ctx, "https://meta.fabricmc.net/v2/versions/game")
		if err != nil {
			return fmt.Errorf("fetch fabric game versions: %w", err)
		}
		var games []struct {
			Version string `json:"version"`
			Stable  bool   `json:"stable"`
		}
		if err := json.Unmarshal(body, &games); err != nil {
			return fmt.Errorf("parse fabric game versions: %w", err)
		}
		// List is newest-first; take the first stable release version.
		for _, g := range games {
			if g.Stable && !strings.Contains(g.Version, "_") {
				mc = g.Version
				break
			}
		}
		if mc == "" {
			return fmt.Errorf("fabric meta returned no stable game version")
		}
	}

	// Latest loader + installer versions.
	latest := func(path string) (string, error) {
		body, err := fetchJSON(ctx, "https://meta.fabricmc.net/v2/versions/"+path)
		if err != nil {
			return "", err
		}
		var vs []struct {
			Version string `json:"version"`
		}
		if err := json.Unmarshal(body, &vs); err != nil {
			return "", err
		}
		if len(vs) == 0 {
			return "", fmt.Errorf("empty version list for %s", path)
		}
		// Lists are newest-first.
		return vs[0].Version, nil
	}
	loader, err := latest("loader")
	if err != nil {
		return fmt.Errorf("fetch fabric loader versions: %w", err)
	}
	installer, err := latest("installer")
	if err != nil {
		return fmt.Errorf("fetch fabric installer versions: %w", err)
	}

	jarInfoURL := fmt.Sprintf("https://meta.fabricmc.net/v2/versions/loader/%s/%s/%s/server/jar", mc, loader, installer)
	body, err := fetchJSON(ctx, jarInfoURL)
	if err != nil {
		return fmt.Errorf("fetch fabric server jar info: %w", err)
	}
	var ji struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(body, &ji); err != nil || ji.URL == "" {
		return fmt.Errorf("fabric server jar info missing url")
	}
	if err := validateDownloadURL(ji.URL); err != nil {
		return err
	}
	return downloadTo(ctx, ji.URL, filepath.Join(dir, "fabric-server-launch.jar"), maxDownloadBytes)
}

// ---- installer-based flavors (Forge, NeoForge, Spigot, Quilt) -----------------
// These flavors ship an installer jar instead of a runnable server jar. The
// installer is executed once inside a throwaway Java container with the server
// directory mounted, producing the runnable files (libraries/, run.sh, ...).

const javaInstallerImage = "eclipse-temurin:21-jre"

// mavenMetadata fetches a Maven maven-metadata.xml and returns versioning info.
func mavenMetadata(ctx context.Context, metaURL string) (latest, release string, versions []string, err error) {
	body, err := fetchJSON(ctx, metaURL)
	if err != nil {
		return "", "", nil, err
	}
	var raw struct {
		XMLName    xml.Name `xml:"metadata"`
		Versioning struct {
			Latest   string `xml:"latest"`
			Release  string `xml:"release"`
			Versions struct {
				Version []string `xml:"version"`
			} `xml:"versions"`
		} `xml:"versioning"`
	}
	if err := xml.Unmarshal(body, &raw); err != nil {
		return "", "", nil, fmt.Errorf("parse maven metadata: %w", err)
	}
	return raw.Versioning.Latest, raw.Versioning.Release, raw.Versioning.Versions.Version, nil
}

// pickForgeVersion selects a Forge version for the requested MC version.
// Forge versions look like "1.21.1-52.1.21" (MC version + forge build).
func pickForgeVersion(mcVersion string, versions []string, release string) (string, error) {
	if mcVersion == "" || mcVersion == "latest" {
		if release != "" {
			return release, nil
		}
		if len(versions) > 0 {
			return versions[len(versions)-1], nil
		}
		return "", fmt.Errorf("no forge versions found")
	}
	prefix := mcVersion + "-"
	var best string
	for _, v := range versions {
		if !strings.HasPrefix(v, prefix) {
			continue
		}
		forgePart := strings.TrimPrefix(v, prefix)
		if best == "" || compareDottedVersions(forgePart, strings.TrimPrefix(best, prefix)) > 0 {
			best = v
		}
	}
	if best == "" {
		return "", fmt.Errorf("no forge build for minecraft %s", mcVersion)
	}
	return best, nil
}

// pickNeoForgeVersion maps a Minecraft version to the NeoForge version scheme
// (MC 1.21.1 -> "21.1", MC 1.20.6 -> "20.6", MC 1.21 -> "21.0").
func pickNeoForgeVersion(mcVersion string, versions []string, release string) (string, error) {
	if mcVersion == "" || mcVersion == "latest" {
		if release != "" {
			return release, nil
		}
		if len(versions) > 0 {
			return versions[len(versions)-1], nil
		}
		return "", fmt.Errorf("no neoforge versions found")
	}
	// Exact neoforge-style version or prefix match.
	parts := strings.Split(mcVersion, ".")
	var prefix string
	if len(parts) >= 3 {
		prefix = parts[1] + "." + parts[2]
	} else if len(parts) == 2 {
		prefix = parts[1] + ".0"
	}
	var best string
	for _, v := range versions {
		if prefix != "" && strings.HasPrefix(v, prefix+".") {
			if best == "" || compareDottedVersions(v, best) > 0 {
				best = v
			}
		} else if v == mcVersion {
			return v, nil
		}
	}
	if best == "" {
		return "", fmt.Errorf("no neoforge build for minecraft %s", mcVersion)
	}
	return best, nil
}

// compareDottedVersions compares "1.2.3"-style numeric versions.
func compareDottedVersions(a, b string) int {
	pa, pb := strings.FieldsFunc(a, func(r rune) bool { return r == '.' || r == '-' }),
		strings.FieldsFunc(b, func(r rune) bool { return r == '.' || r == '-' })
	for i := 0; i < len(pa) || i < len(pb); i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x - y
		}
	}
	return 0
}

// installMavenInstaller downloads a Forge/NeoForge installer jar and executes it
// inside a throwaway Java container to produce the runnable server files.
func installMavenInstaller(ctx context.Context, drv runtime.Driver, dir, name, mavenBase, installArg, version string) error {
	mcVersion := version
	if mcVersion == "" || mcVersion == "latest" {
		mcVersion = "latest"
	} else {
		// Resolve a friendly MC version (e.g. "1.21") to an exact release.
		resolved, err := resolveMinecraftVersionID(ctx, mcVersion)
		if err == nil {
			mcVersion = resolved
		}
		// If resolution fails (e.g. already an exact forge-style version), keep it.
	}

	_, release, versions, err := mavenMetadata(ctx, mavenBase+"/maven-metadata.xml")
	if err != nil {
		return fmt.Errorf("fetch %s maven metadata: %w", name, err)
	}
	var pick string
	if name == "forge" {
		pick, err = pickForgeVersion(mcVersion, versions, release)
	} else {
		pick, err = pickNeoForgeVersion(mcVersion, versions, release)
	}
	if err != nil {
		return err
	}

	jarName := name + "-installer.jar"
	jarURL := fmt.Sprintf("%s/%s/%s-%s-installer.jar", mavenBase, pick, name, pick)
	if err := validateDownloadURL(jarURL); err != nil {
		return err
	}
	if err := downloadTo(ctx, jarURL, filepath.Join(dir, jarName), maxDownloadBytes); err != nil {
		return err
	}
	return runJavaContainer(ctx, drv, dir, javaInstallerImage, jarName, []string{installArg})
}

// resolveMinecraftVersionID resolves "latest"/partial versions to an exact
// Minecraft release id using the Mojang manifest.
func resolveMinecraftVersionID(ctx context.Context, version string) (string, error) {
	manifest, err := fetchJSON(ctx, mojangManifestURL)
	if err != nil {
		return "", fmt.Errorf("fetch version manifest: %w", err)
	}
	var m struct {
		Latest struct {
			Release string `json:"release"`
		} `json:"latest"`
		Versions []struct {
			ID string `json:"id"`
		} `json:"versions"`
	}
	if err := json.Unmarshal(manifest, &m); err != nil {
		return "", fmt.Errorf("parse version manifest: %w", err)
	}
	target := version
	if target == "" || target == "latest" || target == "latest.release" {
		return m.Latest.Release, nil
	}
	for _, v := range m.Versions {
		if v.ID == target {
			return target, nil
		}
	}
	// Allow major.minor shorthand like "1.21" -> newest 1.21.x release.
	prefix := target + "."
	best := ""
	for _, v := range m.Versions {
		if strings.HasPrefix(v.ID, prefix) && (best == "" || compareDottedVersions(v.ID, best) > 0) {
			best = v.ID
		}
	}
	if best == "" {
		return "", fmt.Errorf("minecraft version %q not found", target)
	}
	return best, nil
}

// installSpigot downloads BuildTools and compiles the requested Spigot version.
func installSpigot(ctx context.Context, drv runtime.Driver, dir, version string) error {
	mcVersion := version
	if mcVersion == "" || mcVersion == "latest" {
		v, err := resolveMinecraftVersionID(ctx, "latest")
		if err != nil {
			return err
		}
		mcVersion = v
	} else if resolved, err := resolveMinecraftVersionID(ctx, mcVersion); err == nil {
		mcVersion = resolved
	}

	btURL := "https://hub.spigotmc.org/jenkins/job/BuildTools/lastSuccessfulBuild/artifact/target/BuildTools.jar"
	if err := validateDownloadURL(btURL); err != nil {
		return err
	}
	if err := downloadTo(ctx, btURL, filepath.Join(dir, "BuildTools.jar"), maxDownloadBytes); err != nil {
		return fmt.Errorf("download BuildTools: %w", err)
	}
	if err := runJavaContainer(ctx, drv, dir, javaInstallerImage, "BuildTools.jar", []string{"--rev", mcVersion}); err != nil {
		return fmt.Errorf("spigot build failed (this can take 10+ minutes): %w", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "spigot.jar")); err != nil {
		return fmt.Errorf("BuildTools finished but spigot.jar was not produced")
	}
	return nil
}

// installQuilt downloads the Quilt installer and runs it to produce
// quilt-server-launch.jar for the requested Minecraft version.
func installQuilt(ctx context.Context, drv runtime.Driver, dir, version string) error {
	mcVersion := version
	if mcVersion == "" || mcVersion == "latest" {
		v, err := resolveMinecraftVersionID(ctx, "latest")
		if err != nil {
			return err
		}
		mcVersion = v
	} else if resolved, err := resolveMinecraftVersionID(ctx, mcVersion); err == nil {
		mcVersion = resolved
	}

	_, release, _, err := mavenMetadata(ctx, "https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/maven-metadata.xml")
	if err != nil {
		return fmt.Errorf("fetch quilt installer metadata: %w", err)
	}
	installerVer := release
	if installerVer == "" {
		return fmt.Errorf("quilt installer metadata has no release version")
	}
	jarName := "quilt-installer.jar"
	jarURL := fmt.Sprintf("https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/%s/quilt-installer-%s.jar", installerVer, installerVer)
	if err := validateDownloadURL(jarURL); err != nil {
		return err
	}
	if err := downloadTo(ctx, jarURL, filepath.Join(dir, jarName), maxDownloadBytes); err != nil {
		return fmt.Errorf("download quilt installer: %w", err)
	}
	if err := runJavaContainer(ctx, drv, dir, javaInstallerImage, jarName,
		[]string{"install", "server", mcVersion, "--download-server", "--install-dir=."}); err != nil {
		return fmt.Errorf("quilt install failed: %w", err)
	}
	return nil
}

// runJavaContainer executes `java -jar <jar> <args>` inside a throwaway
// container on the node's own runtime, with the server directory mounted
// at /data. Used by installer-based flavors (Forge, NeoForge, Spigot,
// Quilt) whose installer jars must run once to produce server files.
func runJavaContainer(ctx context.Context, drv runtime.Driver, dir, image, jar string, args []string) error {
	if image == "" {
		image = javaInstallerImage
	}
	if jar == "" || strings.Contains(jar, "..") || filepath.IsAbs(jar) || strings.ContainsAny(jar, `/\\`) {
		return fmt.Errorf("invalid jar name %q", jar)
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return err
	}
	// Generous timeout: Spigot BuildTools can take 10+ minutes.
	ctx, cancel := context.WithTimeout(ctx, 25*time.Minute)
	defer cancel()

	var cmdline strings.Builder
	cmdline.WriteString("java -jar /data/" + jar)
	for _, a := range args {
		cmdline.WriteByte(' ')
		cmdline.WriteString(shellQuote(a))
	}
	name := fmt.Sprintf("nex-inst-%d", time.Now().UnixNano())
	if _, err := drv.Create(ctx, &runtime.Spec{
		Name:    name,
		Image:   image,
		WorkDir: "/data",
		HostDir: abs,
		Command: cmdline.String(),
		User:    dirOwner(abs),
	}); err != nil {
		return fmt.Errorf("create installer container: %w", err)
	}
	defer func() { _ = drv.Remove(context.Background(), name) }()

	if err := drv.Start(ctx, name); err != nil {
		return fmt.Errorf("start installer container: %w", err)
	}

	var logBuf bytes.Buffer
	logDone := make(chan struct{})
	go func() {
		defer close(logDone)
		_ = drv.Logs(ctx, name, &logBuf, &logBuf)
	}()

	// Wait for the container to exit.
	var handle *runtime.Handle
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		h, err := drv.Inspect(ctx, name)
		if err == nil && h.Status == "exited" {
			handle = h
			break
		}
		select {
		case <-ctx.Done():
			_ = drv.Kill(context.Background(), name)
			return fmt.Errorf("installer timed out or was cancelled: %w", ctx.Err())
		case <-ticker.C:
		}
	}
	// Give the log streamer a moment to flush the final output.
	select {
	case <-logDone:
	case <-time.After(5 * time.Second):
	}

	if handle.ExitCode != 0 {
		tail := logBuf.String()
		if len(tail) > 1500 {
			tail = tail[len(tail)-1500:]
		}
		return fmt.Errorf("java installer exited with code %d\n%s", handle.ExitCode, tail)
	}
	return nil
}

// shellQuote single-quotes a string for safe use in `sh -c` commands.
func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// installBungeeCord downloads an official BungeeCord build from the project's
// GitHub releases. version: "latest"/empty or a build tag like "b2115"/"2115".
func installBungeeCord(ctx context.Context, dir, version string) error {
	v := strings.TrimSpace(version)
	var jarURL string
	switch {
	case v == "" || v == "latest":
		jarURL = "https://github.com/SpigotMC/BungeeCord/releases/latest/download/BungeeCord.jar"
	default:
		v = strings.TrimPrefix(strings.ToLower(v), "build/")
		v = strings.TrimPrefix(v, "b")
		if !isDigits(v) {
			return fmt.Errorf("bungeecord version must be a build number like \"b2115\", got %q", version)
		}
		jarURL = "https://github.com/SpigotMC/BungeeCord/releases/download/build/b" + v + "/BungeeCord.jar"
	}
	if err := validateDownloadURL(jarURL); err != nil {
		return err
	}
	return downloadTo(ctx, jarURL, filepath.Join(dir, "BungeeCord.jar"), maxDownloadBytes)
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// sortVersionsDesc orders version strings like "1.21.4" descending.
func sortVersionsDesc(vs []string) {
	for i := 0; i < len(vs); i++ {
		for j := i + 1; j < len(vs); j++ {
			if compareVersions(vs[j], vs[i]) > 0 {
				vs[i], vs[j] = vs[j], vs[i]
			}
		}
	}
}

func compareVersions(a, b string) int {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < len(pa) || i < len(pb); i++ {
		var x, y int
		if i < len(pa) {
			fmt.Sscanf(pa[i], "%d", &x)
		}
		if i < len(pb) {
			fmt.Sscanf(pb[i], "%d", &y)
		}
		if x != y {
			return x - y
		}
	}
	return 0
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
