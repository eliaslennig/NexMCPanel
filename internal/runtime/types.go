// Package runtime defines the container runtime abstraction used by the
// agent. The production driver is internal/nexruntime — NexMCPanel's own
// container runtime (OCI registry client, overlay rootfs, runc exec).
package runtime

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Spec describes a container to run.
type Spec struct {
	Name        string // container name, e.g. nex-<serverid8>
	Image       string // OCI image
	WorkDir     string // mount point inside container
	HostDir     string // host directory bind-mounted to WorkDir
	Env         map[string]string
	MemoryMB    int
	MemoryMinMB int         // reservation; 0 = unset
	CPUPercent  int         // percent of one core
	Ports       map[int]int // hostPort -> containerPort (TCP); DNAT-published into the container netns
	UDPPorts    []int       // host==container UDP ports to publish
	Command     string      // shell command run inside container
	User        string      // uid:gid inside container; empty = image default
	ServerID    string      // nex server UUID
	StopTimeout time.Duration
}

// Handle is a running (or known) container.
type Handle struct {
	Name        string
	ContainerID string
	Status      string // created|running|exited|dead
	ExitCode    int
}

// Driver is the container runtime abstraction.
type Driver interface {
	// Create provisions the container (does not start it).
	Create(ctx context.Context, spec *Spec) (*Handle, error)
	Start(ctx context.Context, name string) error
	Stop(ctx context.Context, name string, timeout time.Duration) error
	Kill(ctx context.Context, name string) error
	Remove(ctx context.Context, name string) error
	Inspect(ctx context.Context, name string) (*Handle, error)
	// Logs streams container output until ctx is cancelled or the container exits.
	Logs(ctx context.Context, name string, stdout, stderr io.Writer) error
	// Stdin opens a pipe to the container's stdin. The returned writer must be
	// closed by the caller when finished; implementations may return a no-op
	// closer if unsupported.
	Stdin(ctx context.Context, name string) (io.WriteCloser, error)
	// Stats returns a point-in-time CPU/memory reading for a running
	// container. It should only be called for running containers.
	Stats(ctx context.Context, name string) (*ContainerStats, error)
}

// ContainerStats is a point-in-time resource reading for one container.
type ContainerStats struct {
	CPUPercent  float64 // percent of one core (100% = one core)
	MemoryUsed  int64   // bytes currently used
	MemoryLimit int64   // bytes the container may use
}

// ContainerName derives the container name for a server.
func ContainerName(serverID string) string {
	id := strings.ReplaceAll(serverID, "-", "")
	if len(id) > 12 {
		id = id[:12]
	}
	return "nex-" + id
}

// ContainerDataUID/GID is the host uid/gid that server data directories
// are chowned to. Containers run directly on host uids (no user
// namespace — the shim-mounted overlay can't be remounted inside a
// child userns), so the server process runs as this unprivileged uid:
// never root, Paper's "running as root" warning stays silent.
const (
	ContainerDataUID = 1001000
	ContainerDataGID = 1001000
)

// ChownDataTree re-owns every entry under root to the container data
// uid/gid. The agent runs as root, so anything it writes into a server
// dir (installs, file-manager saves, backup restores) would otherwise
// be unreadable/unwritable for the unprivileged container uid.
// Best effort: individual failures are ignored.
func ChownDataTree(root string) {
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		_ = os.Lchown(path, ContainerDataUID, ContainerDataGID)
		return nil
	})
}

// EnsureServerDir creates the host directory for a server's data.
func EnsureServerDir(root, serverID string) (string, error) {
	// Guard against path traversal: serverID must be a UUID.
	if !isUUIDish(serverID) {
		return "", errors.New("invalid server id")
	}
	dir := filepath.Join(root, "servers", serverID)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return "", err
	}
	// Ownership decides the container uid (dirOwner). Chown to the
	// dedicated data uid so servers never run as root; ignored when the
	// agent lacks privilege (dev machines).
	_ = os.Chown(dir, ContainerDataUID, ContainerDataGID)
	return dir, nil
}

func isUUIDish(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
				return false
			}
		}
	}
	return true
}

// ParseImageEnv validates an image reference (no shell metacharacters).
func ParseImageEnv(image string) (string, error) {
	image = strings.TrimSpace(image)
	if image == "" || strings.ContainsAny(image, " \t\n\"'") {
		return "", errors.New("invalid image reference")
	}
	return image, nil
}
