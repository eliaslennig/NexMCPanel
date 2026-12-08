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

// teardownRootfs unmounts a leftover overlay (e.g. after a shim crash).
// The mount itself is performed by nex-shim immediately before `runc run`.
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
	if err := os.WriteFile(hosts, []byte("127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n127.0.1.1 "+name+" "+name+"\n"), 0o644); err != nil {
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
	// Userns: container uid 0 maps to host usernsHostBase — even a
	// container-root process is an unprivileged host uid.
	UidMappings []ociIDMap `json:"uidMappings,omitempty"`
	GidMappings []ociIDMap `json:"gidMappings,omitempty"`
	// Seccomp: default allow + errno blocklist for dangerous syscalls.
	Seccomp *ociSeccomp `json:"seccomp,omitempty"`
}

// ociSeccomp is the subset of the OCI seccomp profile we emit.
type ociSeccomp struct {
	DefaultAction string           `json:"defaultAction"`
	Architectures []string         `json:"architectures"`
	Syscalls      []ociSeccompRule `json:"syscalls"`
}

type ociSeccompRule struct {
	Names    []string `json:"names"`
	Action   string   `json:"action"`
	ErrnoRet uint     `json:"errnoRet"`
}

type ociNamespace struct {
	Type string `json:"type"`
	Path string `json:"path,omitempty"`
}

// ociIDMap is a uid/gid mapping entry for the user namespace.
type ociIDMap struct {
	ContainerID uint32 `json:"containerID"`
	HostID      uint32 `json:"hostID"`
	Size        uint32 `json:"size"`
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
	// then 1000:1000. spec.User carries HOST uids (the bind-mounted data
	// dir's owner); translate into the container's user namespace below.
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
	// Host uid → container uid via the userns mapping. Uids outside the
	// mapped range stay as-is and appear as overflow/nobody inside.
	uid = hostToContainerID(uid)
	gid = hostToContainerID(gid)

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
		// Writable scratch space — image /tmp dirs are often root-owned
		// 0755 which breaks unprivileged users (ImageIO temp files etc.).
		{Destination: "/tmp", Type: "tmpfs", Source: "tmpfs", Options: []string{"nosuid", "nodev", "mode=1777"}},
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
			// pid, ipc, uts, mount, user, network — full isolation.
			// The network namespace is pre-created by the agent
			// (veth + iptables) and joined via path; see netalloc.go.
			Namespaces: []ociNamespace{
				{Type: "pid"}, {Type: "ipc"}, {Type: "uts"}, {Type: "mount"},
				{Type: "user"},
				{Type: "network", Path: netnsPath(spec.Name)},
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
			UidMappings: []ociIDMap{
				{ContainerID: 0, HostID: usernsHostBase, Size: usernsSize},
			},
			GidMappings: []ociIDMap{
				{ContainerID: 0, HostID: usernsHostBase, Size: usernsSize},
			},
			Seccomp: defaultSeccomp(),
		},
	}, nil
}

// User-namespace layout: container uid/gid 0..65535 map onto the host
// range [usernsHostBase, usernsHostBase+usernsSize). Container "root" is
// therefore host uid usernsHostBase — unprivileged. Server data lives on
// the host at usernsHostBase+dataInsideUID so it appears inside as
// dataInsideUID (1000), which also silences the "running as root" warning
// from game servers.
const (
	usernsHostBase = 1000000
	usernsSize     = 65536
	// ContainerDataUID/GID live in internal/runtime (shared with the
	// agent's chown logic): host 1001000 == container uid 1000.
)

// hostToContainerID translates a host uid/gid into the container's user
// namespace. Values inside the mapped range shift down; anything else
// (e.g. real root-owned leftovers) stays literal and shows as overflow.
func hostToContainerID(host uint32) uint32 {
	if host >= usernsHostBase && host < usernsHostBase+usernsSize {
		return host - usernsHostBase
	}
	return host
}

// netnsPath is where `ip netns add` bind-mounts the container's network
// namespace; the OCI spec joins it via the namespace path.
func netnsPath(name string) string {
	return "/var/run/netns/nex-" + name
}

// defaultSeccomp is a blocklist profile: allow everything except syscalls
// that escape namespaces, tamper with the kernel or abuse io_uring. An
// allowlist would risk breaking JVMs/plugins we can't test; the caps +
// userns + mount-ns isolation already removes most of their power.
func defaultSeccomp() *ociSeccomp {
	blocked := []string{
		// namespace / mount escapes
		"mount", "umount2", "pivot_root", "move_mount", "open_tree",
		"fsopen", "fsconfig", "fsmount", "fspick", "mount_setattr",
		"unshare", "setns", "chroot",
		// kernel modules / kexec / reboot
		"init_module", "finit_module", "delete_module", "kexec_load",
		"kexec_file_load", "reboot", "acct",
		// privileged kernel interfaces. perf_event_open, ptrace and
		// process_vm_* deliberately stay allowed: spark's bundled
		// async-profiler needs them, and the pid namespace already
		// confines them to the container's own processes.
		"bpf", "lookup_dcookie", "syslog",
		"iopl", "ioperm", "pciconfig_iobase", "pciconfig_read",
		"pciconfig_write", "_sysctl", "create_module", "query_module",
		"nfsservctl", "get_kernel_syms", "uselib", "ustat", "vhangup",
		"quotactl", "quotactl_fd", "swapon", "swapoff",
		// key management & io_uring (not needed by game servers)
		"add_key", "request_key", "keyctl",
		"keyctl_read", "keyctl_instantiate", "keyctl_instantiate_iov",
		"keyctl_negate", "keyctl_revoke", "keyctl_chown", "keyctl_setperm",
		"keyctl_describe", "keyctl_clear", "keyctl_link", "keyctl_unlink",
		"keyctl_search", "keyctl_watch_key", "keyctl_session_to_parent",
		"keyctl_get_persistent", "keyctl_dh_compute",
		"keyctl_pkey_query", "keyctl_pkey_encrypt", "keyctl_pkey_decrypt",
		"keyctl_pkey_sign", "keyctl_pkey_verify",
		"io_uring_setup", "io_uring_enter", "io_uring_register",
	}
	return &ociSeccomp{
		DefaultAction: "SCMP_ACT_ALLOW",
		Architectures: []string{"SCMP_ARCH_X86_64", "SCMP_ARCH_X86", "SCMP_ARCH_X32"},
		Syscalls: []ociSeccompRule{
			// EPERM — without errnoRet a blocked syscall could return 0.
			{Names: blocked, Action: "SCMP_ACT_ERRNO", ErrnoRet: 1},
		},
	}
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
