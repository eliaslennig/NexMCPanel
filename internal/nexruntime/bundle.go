package nexruntime

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/eliaslennig/NexMCPanel/internal/runtime"
)

// bundleDir returns the per-container working directory.
func (d *DriverImpl) bundleDir(name string) string {
	return filepath.Join(d.root, "containers", name)
}

// prepareRootfs mounts the overlay filesystem for a container:
// lowerdir = extracted image rootfs, upper/work = per-container dirs,
// merged = bundle/rootfs — the standard OCI layout runc expects.
func (d *DriverImpl) prepareRootfs(cdir, bundleDir, imageRootfs string) (string, error) {
	upper := filepath.Join(cdir, "upper")
	work := filepath.Join(cdir, "work")
	merged := filepath.Join(bundleDir, "rootfs")
	for _, p := range []string{upper, work, merged} {
		if err := os.MkdirAll(p, 0o755); err != nil {
			return "", err
		}
	}
	// Already mounted? (idempotent re-create)
	if mounted(merged) {
		return merged, nil
	}
	opts := fmt.Sprintf("lowerdir=%s,upperdir=%s,workdir=%s", imageRootfs, upper, work)
	if err := unixMount("overlay", merged, "overlay", opts); err != nil {
		return "", fmt.Errorf("overlay mount: %w", err)
	}
	return merged, nil
}

func (d *DriverImpl) teardownRootfs(cdir, bundleDir string) {
	merged := filepath.Join(bundleDir, "rootfs")
	if mounted(merged) {
		_ = unixUnmount(merged)
	}
}

// mounted reports whether target is a mountpoint.
func mounted(target string) bool {
	// /proc/self/mountinfo contains the target as a field; a cheap check.
	b, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		return false
	}
	needle := " " + target + " "
	return strings.Contains(string(b), needle)
}

// networkFiles writes resolv.conf/hosts/hostname for the container and
// returns their paths for bind-mounting into the spec.
func (d *DriverImpl) networkFiles(cdir, name string) (resolv, hosts, hostname string, err error) {
	etcDir := filepath.Join(cdir, "etc")
	if err := os.MkdirAll(etcDir, 0o755); err != nil {
		return "", "", "", err
	}
	resolv = filepath.Join(etcDir, "resolv.conf")
	hosts = filepath.Join(etcDir, "hosts")
	hostname = filepath.Join(etcDir, "hostname")

	// resolv.conf: copy the host's so DNS works identically.
	hostResolv, rerr := os.ReadFile("/etc/resolv.conf")
	var content []byte
	if rerr == nil && len(hostResolv) > 0 {
		content = hostResolv
	} else {
		content = []byte("nameserver 1.1.1.1\nnameserver 8.8.8.8\n")
	}
	if err := os.WriteFile(resolv, content, 0o644); err != nil {
		return "", "", "", err
	}
	if err := os.WriteFile(hosts, []byte("127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n"+name+" "+name+"\n"), 0o644); err != nil {
		return "", "", "", err
	}
	if err := os.WriteFile(hostname, []byte(name+"\n"), 0o644); err != nil {
		return "", "", "", err
	}
	return resolv, hosts, hostname, nil
}

// ociSpec is the subset of the OCI runtime spec we emit (config.json).
type ociSpec struct {
	OCIVersion string     `json:"ociVersion"`
	Process    ociProcess `json:"process"`
	Root       ociRoot    `json:"root"`
	Hostname   string     `json:"hostname"`
	Mounts     []ociMount `json:"mounts"`
	Linux      *ociLinux  `json:"linux,omitempty"`
}

type ociProcess struct {
	Terminal        bool        `json:"terminal"`
	User            ociUser     `json:"user"`
	Args            []string    `json:"args"`
	Env             []string    `json:"env"`
	Cwd             string      `json:"cwd"`
	Capabilities    *ociCaps    `json:"capabilities,omitempty"`
	NoNewPrivileges bool        `json:"noNewPrivileges"`
	Rlimits         []ociRlimit `json:"rlimits,omitempty"`
}

type ociUser struct {
	UID uint32 `json:"uid"`
	GID uint32 `json:"gid"`
}

type ociCaps struct {
	Bounding    []string `json:"bounding"`
	Effective   []string `json:"effective"`
	Permitted   []string `json:"permitted"`
	Inheritable []string `json:"inheritable"`
	Ambient     []string `json:"ambient"`
}

type ociRlimit struct {
	Type string `json:"type"`
	Hard uint64 `json:"hard"`
	Soft uint64 `json:"soft"`
}

type ociRoot struct {
	Path     string `json:"path"`
	Readonly bool   `json:"readonly"`
}

type ociMount struct {
	Destination string   `json:"destination"`
	Type        string   `json:"type"`
	Source      string   `json:"source"`
	Options     []string `json:"options,omitempty"`
}

type ociLinux struct {
	Namespaces    []ociNamespace `json:"namespaces"`
	MaskedPaths   []string       `json:"maskedPaths,omitempty"`
	ReadonlyPaths []string       `json:"readonlyPaths,omitempty"`
	CgroupsPath   string         `json:"cgroupsPath,omitempty"`
	Resources     *ociResources  `json:"resources,omitempty"`
}

type ociNamespace struct {
	Type string `json:"type"`
}

type ociResources struct {
	Memory *ociMemory `json:"memory,omitempty"`
	CPU    *ociCPU    `json:"cpu,omitempty"`
	Pids   *ociPids   `json:"pids,omitempty"`
}

type ociMemory struct {
	Limit int64 `json:"limit"`
	// Reservation maps to memory.low — soft guarantee, best effort.
	Reservation int64 `json:"reservation,omitempty"`
}

type ociCPU struct {
	Quota  int64 `json:"quota"`
	Period int64 `json:"period"`
}

type ociPids struct {
	Limit int64 `json:"limit"`
}

// buildSpec converts a runtime.Spec + pulled image into an OCI config.json.
func (d *DriverImpl) buildSpec(spec *runtime.Spec, img *ociImage, hostDir, resolv, hosts, hostname string) (*ociSpec, error) {
	// Args: image entrypoint + (spec.Command as sh -c, else image Cmd).
	args := append([]string{}, img.Entrypoint...)
	if spec.Command != "" {
		args = append(args, "sh", "-c", spec.Command)
	} else {
		args = append(args, img.Cmd...)
	}
	if len(args) == 0 {
		return nil, fmt.Errorf("image %s has no entrypoint/cmd and no startup command given", spec.Image)
	}

	// Env: image env first, spec overrides by key.
	envMap := map[string]string{}
	var envOrder []string
	for _, e := range img.Env {
		if k, v, ok := strings.Cut(e, "="); ok {
			envMap[k] = v
			envOrder = append(envOrder, k)
		}
	}
	var specKeys []string
	for k := range spec.Env {
		specKeys = append(specKeys, k)
	}
	// Deterministic order: image keys then new spec keys sorted.
	seen := map[string]bool{}
	var env []string
	for _, k := range envOrder {
		env = append(env, k+"="+envMap[k])
		seen[k] = true
	}
	for i := 0; i < len(specKeys); i++ {
		for j := i + 1; j < len(specKeys); j++ {
			if specKeys[j] < specKeys[i] {
				specKeys[i], specKeys[j] = specKeys[j], specKeys[i]
			}
		}
	}
	for _, k := range specKeys {
		if seen[k] {
			// Override in place.
			for i, e := range env {
				if strings.HasPrefix(e, k+"=") {
					env[i] = k + "=" + spec.Env[k]
					break
				}
			}
		} else {
			env = append(env, k+"="+spec.Env[k])
		}
	}
	// PATH fallback.
	if envMap["PATH"] == "" {
		env = append([]string{"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"}, env...)
	}

	// User: spec.User ("uid:gid") wins, then image User (numeric only),
	// then 1000:1000.
	uid, gid := uint32(1000), uint32(1000)
	userStr := spec.User
	if userStr == "" {
		userStr = img.User
	}
	if userStr != "" {
		if u, g, ok := parseUser(userStr); ok {
			uid, gid = u, g
		}
	}

	workDir := spec.WorkDir
	if workDir == "" {
		workDir = img.WorkingDir
	}
	if workDir == "" {
		workDir = "/data"
	}

	mounts := []ociMount{
		{Destination: "/proc", Type: "proc", Source: "proc"},
		{Destination: "/dev", Type: "tmpfs", Source: "tmpfs", Options: []string{"nosuid", "strictatime", "mode=755", "size=65536k"}},
		{Destination: "/dev/pts", Type: "devpts", Source: "devpts", Options: []string{"nosuid", "noexec", "newinstance", "ptmxmode=0666", "mode=0620", "gid=5"}},
		{Destination: "/dev/shm", Type: "tmpfs", Source: "shm", Options: []string{"nosuid", "noexec", "nodev", "mode=1777", "size=65536k"}},
		{Destination: "/dev/mqueue", Type: "mqueue", Source: "mqueue", Options: []string{"nosuid", "noexec", "nodev"}},
		{Destination: "/sys", Type: "sysfs", Source: "sysfs", Options: []string{"nosuid", "noexec", "nodev", "ro"}},
		// Server data bind-mount.
		{Destination: workDir, Type: "bind", Source: hostDir, Options: []string{"rbind", "rw"}},
		{Destination: "/etc/resolv.conf", Type: "bind", Source: resolv, Options: []string{"rbind", "ro"}},
		{Destination: "/etc/hosts", Type: "bind", Source: hosts, Options: []string{"rbind", "ro"}},
		{Destination: "/etc/hostname", Type: "bind", Source: hostname, Options: []string{"rbind", "ro"}},
	}

	// cgroup limits.
	res := &ociResources{}
	if spec.MemoryMB > 0 {
		res.Memory = &ociMemory{Limit: int64(spec.MemoryMB) * 1024 * 1024}
		if spec.MemoryMinMB > 0 {
			res.Memory.Reservation = int64(spec.MemoryMinMB) * 1024 * 1024
		}
	}
	if spec.CPUPercent > 0 {
		// cpu.max: quota/period. percent% of one core → quota = pct*1000, period=100000
		res.CPU = &ociCPU{Quota: int64(spec.CPUPercent) * 1000, Period: 100000}
	}
	res.Pids = &ociPids{Limit: 1024}

	return &ociSpec{
		OCIVersion: "1.0.2",
		Process: ociProcess{
			Terminal: false,
			User:     ociUser{UID: uid, GID: gid},
			Args:     args,
			Env:      env,
			Cwd:      workDir,
			Capabilities: &ociCaps{
				Bounding:    []string{},
				Effective:   []string{},
				Permitted:   []string{},
				Inheritable: []string{},
				Ambient:     []string{},
			},
			NoNewPrivileges: true,
			Rlimits: []ociRlimit{
				// Keep well under typical systemd LimitNOFILE ceilings;
				// runc rejects values the runtime cannot raise to.
				{Type: "RLIMIT_NOFILE", Hard: 1048576, Soft: 65536},
			},
		},
		Root:     ociRoot{Path: "rootfs", Readonly: false},
		Hostname: spec.Name,
		Mounts:   mounts,
		Linux: &ociLinux{
			// pid, ipc, uts, mount — NO network namespace: the container
			// shares the host netns, so game ports bind directly (v1;
			// dedicated bridge networking comes later).
			Namespaces: []ociNamespace{
				{Type: "pid"}, {Type: "ipc"}, {Type: "uts"}, {Type: "mount"},
			},
			MaskedPaths: []string{
				"/proc/kcore", "/proc/latency_stats", "/proc/timer_list",
				"/proc/sched_debug", "/sys/firmware", "/proc/scsi",
			},
			ReadonlyPaths: []string{
				"/proc/asound", "/proc/bus", "/proc/fs", "/proc/irq",
				"/proc/sys", "/proc/sysrq-trigger",
			},
			CgroupsPath: "nex/" + sanitizeName(spec.Name),
			Resources:   res,
		},
	}, nil
}

func sanitizeName(s string) string {
	return strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, s)
}

// parseUser parses "uid", "uid:gid" or "user:group" (names unsupported →
// falls back to 1000).
func parseUser(s string) (uint32, uint32, bool) {
	parts := strings.SplitN(s, ":", 2)
	uid, err := strconv.ParseUint(parts[0], 10, 32)
	if err != nil {
		return 0, 0, false
	}
	gid := uid
	if len(parts) == 2 {
		if g, err := strconv.ParseUint(parts[1], 10, 32); err == nil {
			gid = g
		}
	}
	return uint32(uid), uint32(gid), true
}
