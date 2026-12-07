package nexruntime

import (
	"archive/tar"
	"bufio"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// imageConfig is the subset of the OCI image config we need.
type imageConfig struct {
	Config struct {
		Env        []string `json:"Env"`
		Entrypoint []string `json:"Entrypoint"`
		Cmd        []string `json:"Cmd"`
		WorkingDir string   `json:"WorkingDir"`
		User       string   `json:"User"`
	} `json:"config"`
}

type manifestDesc struct {
	MediaType string `json:"mediaType"`
	Digest    string `json:"digest"`
	Size      int64  `json:"size"`
}

type imageManifest struct {
	SchemaVersion int            `json:"schemaVersion"`
	MediaType     string         `json:"mediaType"`
	Config        manifestDesc   `json:"config"`
	Layers        []manifestDesc `json:"layers"`
}

// parsedRef splits an image reference into registry/repo/tag.
type parsedRef struct {
	registry string
	repo     string // e.g. library/ubuntu or eliaslennig/nex-paper
	tag      string
	display  string // canonical repo:tag used for storage
}

func parseRef(ref string) (*parsedRef, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return nil, fmt.Errorf("empty image reference")
	}
	// Split off tag/digest.
	rest := ref
	tag := "latest"
	if i := strings.LastIndex(rest, "@"); i >= 0 {
		// digest-pinned: repo@sha256:...
		digest := rest[i+1:]
		repo := rest[:i]
		r, err := splitRepo(repo)
		if err != nil {
			return nil, err
		}
		return &parsedRef{registry: r.reg, repo: r.repo, tag: digest, display: repo + "@" + digest}, nil
	}
	if i := strings.LastIndex(rest, ":"); i >= 0 && !strings.Contains(rest[i:], "/") {
		tag = rest[i+1:]
		rest = rest[:i]
	}
	r, err := splitRepo(rest)
	if err != nil {
		return nil, err
	}
	return &parsedRef{registry: r.reg, repo: r.repo, tag: tag, display: rest + ":" + tag}, nil
}

func splitRepo(s string) (struct{ reg, repo string }, error) {
	var out struct{ reg, repo string }
	parts := strings.SplitN(s, "/", 2)
	if len(parts) == 2 && (strings.Contains(parts[0], ".") || strings.Contains(parts[0], ":") || parts[0] == "localhost") {
		out.reg, out.repo = parts[0], parts[1]
	} else {
		out.reg = "registry-1.docker.io"
		if len(parts) == 2 {
			out.repo = parts[0] + "/" + parts[1]
		} else {
			out.repo = "library/" + parts[0]
		}
	}
	return out, nil
}

// safePath makes a storage-safe directory name for repo:tag.
func safePath(s string) string {
	r := strings.NewReplacer("/", "_", ":", "_", "@", "_")
	return r.Replace(s)
}

// ---- registry client --------------------------------------------------------

type registryClient struct {
	hc     *http.Client
	tokens map[string]string
}

func newRegistryClient() *registryClient {
	return &registryClient{
		hc:     &http.Client{Timeout: 10 * time.Minute},
		tokens: map[string]string{},
	}
}

// token fetches an anonymous bearer token for repo on host.
func (rc *registryClient) token(ctx context.Context, host, repo string) (string, error) {
	key := host + "/" + repo
	if t, ok := rc.tokens[key]; ok {
		return t, nil
	}
	// Probe /v2/ to get the auth challenge.
	req, _ := http.NewRequestWithContext(ctx, "GET", "https://"+host+"/v2/", nil)
	resp, err := rc.hc.Do(req)
	if err != nil {
		return "", err
	}
	resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		rc.tokens[key] = ""
		return "", nil // no auth needed
	}
	wwwAuth := resp.Header.Get("WWW-Authenticate")
	if wwwAuth == "" {
		return "", fmt.Errorf("registry %s: unexpected /v2/ status %d", host, resp.StatusCode)
	}
	params := parseAuthParams(wwwAuth)
	realm := params["realm"]
	service := params["service"]
	scope := params["scope"]
	if scope == "" {
		scope = "repository:" + repo + ":pull"
	}
	tq, _ := url.Parse(realm)
	q := tq.Query()
	q.Set("service", service)
	q.Set("scope", scope)
	tq.RawQuery = q.Encode()
	tresp, err := rc.hc.Get(tq.String())
	if err != nil {
		return "", err
	}
	defer tresp.Body.Close()
	var tok struct {
		Token       string `json:"token"`
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(tresp.Body).Decode(&tok); err != nil {
		return "", fmt.Errorf("token fetch: %w", err)
	}
	t := tok.Token
	if t == "" {
		t = tok.AccessToken
	}
	if t == "" {
		return "", fmt.Errorf("empty token from %s", realm)
	}
	rc.tokens[key] = t
	return t, nil
}

func parseAuthParams(header string) map[string]string {
	out := map[string]string{}
	// Strip the auth scheme ("Bearer ", "Basic ") so keys are clean.
	if i := strings.Index(header, " "); i >= 0 {
		header = header[i+1:]
	}
	// e.g. realm="https://auth.docker.io/token",service="registry.docker.io",scope="..."
	for _, part := range strings.Split(header, ",") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 {
			continue
		}
		out[strings.TrimSpace(kv[0])] = strings.Trim(kv[1], `"`)
	}
	return out
}

func (rc *registryClient) do(ctx context.Context, method, url string, accept string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, err
	}
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	return rc.hc.Do(req)
}

const acceptManifest = "application/vnd.oci.image.index.v1+json, " +
	"application/vnd.oci.image.manifest.v1+json, " +
	"application/vnd.docker.distribution.manifest.list.v2+json, " +
	"application/vnd.docker.distribution.manifest.v2+json"

// getManifest fetches a manifest (resolving index → linux/amd64 image).
func (rc *registryClient) getManifest(ctx context.Context, ref *parsedRef) (*imageManifest, string, error) {
	token, err := rc.token(ctx, ref.registry, ref.repo)
	if err != nil {
		return nil, "", err
	}
	url := fmt.Sprintf("https://%s/v2/%s/manifests/%s", ref.registry, ref.repo, ref.tag)
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	req.Header.Set("Accept", acceptManifest)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := rc.hc.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, "", fmt.Errorf("manifest %s: %s: %s", ref.display, resp.Status, strings.TrimSpace(string(b)))
	}
	mt := resp.Header.Get("Content-Type")
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, "", err
	}

	// Index / manifest list → pick linux/amd64.
	if strings.Contains(mt, "index") || strings.Contains(mt, "manifest.list") {
		// Re-parse with platform fields.
		var idxFull struct {
			Manifests []struct {
				manifestDesc
				Platform struct {
					Architecture string `json:"architecture"`
					OS           string `json:"os"`
				} `json:"platform"`
			} `json:"manifests"`
		}
		if err := json.Unmarshal(body, &idxFull); err != nil {
			return nil, "", err
		}
		var chosen *manifestDesc
		for i, m := range idxFull.Manifests {
			if m.Platform.OS == "linux" && m.Platform.Architecture == "amd64" {
				chosen = &idxFull.Manifests[i].manifestDesc
				break
			}
		}
		if chosen == nil && len(idxFull.Manifests) > 0 {
			chosen = &idxFull.Manifests[0].manifestDesc
		}
		if chosen == nil {
			return nil, "", fmt.Errorf("image index %s has no manifests", ref.display)
		}
		return rc.getManifestByDigest(ctx, ref, chosen.Digest)
	}

	var man imageManifest
	if err := json.Unmarshal(body, &man); err != nil {
		return nil, "", err
	}
	return &man, ref.tag, nil
}

func (rc *registryClient) getManifestByDigest(ctx context.Context, ref *parsedRef, digest string) (*imageManifest, string, error) {
	token, err := rc.token(ctx, ref.registry, ref.repo)
	if err != nil {
		return nil, "", err
	}
	url := fmt.Sprintf("https://%s/v2/%s/manifests/%s", ref.registry, ref.repo, digest)
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	req.Header.Set("Accept", acceptManifest)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := rc.hc.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, "", fmt.Errorf("manifest %s@%s: %s", ref.repo, digest, resp.Status)
	}
	var man imageManifest
	if err := json.NewDecoder(resp.Body).Decode(&man); err != nil {
		return nil, "", err
	}
	return &man, digest, nil
}

// fetchBlob downloads a blob to the CAS, verifying its digest.
func (rc *registryClient) fetchBlob(ctx context.Context, ref *parsedRef, digest string, dest string) error {
	token, err := rc.token(ctx, ref.registry, ref.repo)
	if err != nil {
		return err
	}
	url := fmt.Sprintf("https://%s/v2/%s/blobs/%s", ref.registry, ref.repo, digest)
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := rc.hc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("blob %s: %s", digest, resp.Status)
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	tmp := dest + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, h), resp.Body)
	cerr := f.Close()
	if err != nil {
		os.Remove(tmp)
		return err
	}
	if cerr != nil {
		os.Remove(tmp)
		return cerr
	}
	got := "sha256:" + hex.EncodeToString(h.Sum(nil))
	if got != digest {
		os.Remove(tmp)
		return fmt.Errorf("blob digest mismatch: got %s want %s", got, digest)
	}
	return os.Rename(tmp, dest)
}

// ---- image store ------------------------------------------------------------

// imageStore manages pulled images under <root>/images.
type imageStore struct {
	root string
	rc   *registryClient
}

func newImageStore(root string) *imageStore {
	return &imageStore{root: filepath.Join(root, "images"), rc: newRegistryClient()}
}

// ensure pulls the image if not already present and returns its rootfs dir
// plus the OCI image config.
func (s *imageStore) ensure(ctx context.Context, image string, progress func(string)) (*ociImage, error) {
	ref, err := parseRef(image)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(s.root, safePath(ref.display))
	metaPath := filepath.Join(dir, "meta.json")
	if b, err := os.ReadFile(metaPath); err == nil {
		var img ociImage
		if json.Unmarshal(b, &img) == nil && img.Rootfs != "" {
			if _, err := os.Stat(img.Rootfs); err == nil {
				return &img, nil
			}
		}
	}
	return s.pull(ctx, ref, dir, progress)
}

type ociImage struct {
	Ref        string      `json:"ref"`
	Digest     string      `json:"digest"`
	Rootfs     string      `json:"rootfs"`
	Config     imageConfig `json:"-"`
	Env        []string    `json:"env"`
	Entrypoint []string    `json:"entrypoint"`
	Cmd        []string    `json:"cmd"`
	WorkingDir string      `json:"working_dir"`
	User       string      `json:"user"`
}

func (s *imageStore) pull(ctx context.Context, ref *parsedRef, dir string, progress func(string)) (*ociImage, error) {
	if progress != nil {
		progress("resolving " + ref.display)
	}
	man, digest, err := s.rc.getManifest(ctx, ref)
	if err != nil {
		return nil, err
	}
	// CAS blob path: images/cas/<algo>/<hex>
	casPath := func(d string) string {
		parts := strings.SplitN(d, ":", 2)
		if len(parts) != 2 {
			return filepath.Join(s.root, "cas", "sha256", strings.ReplaceAll(d, ":", "_"))
		}
		return filepath.Join(s.root, "cas", parts[0], parts[1])
	}

	// Config blob.
	if progress != nil {
		progress("fetching image config")
	}
	cfgDest := casPath(man.Config.Digest)
	if _, err := os.Stat(cfgDest); os.IsNotExist(err) {
		if err := s.rc.fetchBlob(ctx, ref, man.Config.Digest, cfgDest); err != nil {
			return nil, err
		}
	}
	cfgBytes, err := os.ReadFile(cfgDest)
	if err != nil {
		return nil, err
	}
	var icfg imageConfig
	if err := json.Unmarshal(cfgBytes, &icfg); err != nil {
		return nil, fmt.Errorf("image config: %w", err)
	}

	// Layers → extract into merged rootfs dir.
	rootfs := filepath.Join(dir, "rootfs")
	if err := os.RemoveAll(rootfs); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(rootfs, 0o755); err != nil {
		return nil, err
	}
	for i, l := range man.Layers {
		if progress != nil {
			progress(fmt.Sprintf("extracting layer %d/%d", i+1, len(man.Layers)))
		}
		dest := casPath(l.Digest)
		if _, err := os.Stat(dest); os.IsNotExist(err) {
			if err := s.rc.fetchBlob(ctx, ref, l.Digest, dest); err != nil {
				return nil, err
			}
		}
		if err := extractLayer(dest, rootfs); err != nil {
			return nil, fmt.Errorf("layer %d: %w", i+1, err)
		}
	}

	img := &ociImage{
		Ref:        ref.display,
		Digest:     digest,
		Rootfs:     rootfs,
		Env:        icfg.Config.Env,
		Entrypoint: icfg.Config.Entrypoint,
		Cmd:        icfg.Config.Cmd,
		WorkingDir: icfg.Config.WorkingDir,
		User:       icfg.Config.User,
	}
	meta := map[string]any{
		"ref":         img.Ref,
		"digest":      img.Digest,
		"rootfs":      img.Rootfs,
		"env":         img.Env,
		"entrypoint":  img.Entrypoint,
		"cmd":         img.Cmd,
		"working_dir": img.WorkingDir,
		"user":        img.User,
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	mb, _ := json.MarshalIndent(meta, "", "  ")
	if err := os.WriteFile(filepath.Join(dir, "meta.json"), mb, 0o644); err != nil {
		return nil, err
	}
	return img, nil
}

// extractLayer applies a (possibly gzipped) tar layer onto dest, honoring
// OCI whiteouts.
func extractLayer(blobPath, dest string) error {
	f, err := os.Open(blobPath)
	if err != nil {
		return err
	}
	defer f.Close()

	// Detect compression: gzip magic 1f 8b.
	var r io.Reader = f
	br := bufioNewReader(f)
	if magic, _ := br.Peek(2); len(magic) == 2 && magic[0] == 0x1f && magic[1] == 0x8b {
		gz, err := gzip.NewReader(br)
		if err != nil {
			return err
		}
		defer gz.Close()
		r = gz
	} else {
		r = br
	}

	tr := tar.NewReader(r)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		name := strings.TrimPrefix(hdr.Name, "./")
		if name == "" {
			continue
		}
		// Whiteouts.
		base := filepath.Base(name)
		if base == ".wh..wh..opq" {
			// Opaque dir: clear the corresponding directory.
			d := filepath.Join(dest, filepath.Dir(name))
			if ents, err := os.ReadDir(d); err == nil {
				for _, e := range ents {
					os.RemoveAll(filepath.Join(d, e.Name()))
				}
			}
			continue
		}
		if strings.HasPrefix(base, ".wh.") {
			target := filepath.Join(dest, filepath.Dir(name), strings.TrimPrefix(base, ".wh."))
			os.RemoveAll(target)
			continue
		}
		if strings.Contains(name, "/.wh.") || strings.HasSuffix(name, ".wh.") {
			// Malformed whiteout nested oddly; treat as regular path below.
		}

		target := filepath.Join(dest, name)
		// Path traversal guard.
		if !strings.HasPrefix(target, filepath.Clean(dest)+string(os.PathSeparator)) && target != filepath.Clean(dest) {
			continue
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg, tar.TypeRegA:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			mode := os.FileMode(hdr.Mode & 0o7777)
			out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
			if err != nil {
				return err
			}
			if _, err := io.Copy(out, tr); err != nil {
				out.Close()
				return err
			}
			out.Close()
		case tar.TypeSymlink:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			os.Remove(target)
			if err := os.Symlink(hdr.Linkname, target); err != nil {
				// Existing dir in the way etc.; non-fatal for most images.
			}
		case tar.TypeLink:
			// Hardlink: link to previously extracted path.
			src := filepath.Join(dest, hdr.Linkname)
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			os.Remove(target)
			_ = os.Link(src, target)
		default:
			// devices, fifos, etc. — skip; MC images don't need them.
		}
	}
}

// bufioNewReader returns a buffered reader (small wrapper to keep imports tidy).
func bufioNewReader(r io.Reader) *bufio.Reader {
	return bufio.NewReaderSize(r, 1<<20)
}
