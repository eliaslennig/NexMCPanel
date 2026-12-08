//go:build linux

package agent

import (
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"syscall"

	"github.com/eliaslennig/NexMCPanel/internal/runtime"
)

// migrateServerOwnership re-owns server data to the dedicated container
// data uid (runtime.ContainerDataUID). Anything not already owned by it
// — legacy root files, nex-user files, whatever — becomes unreadable to
// the unprivileged container uid, so every entry is normalized. Runs
// once per sentinel version in the background at agent start.
func (a *Agent) migrateServerOwnership() {
	root := a.dataPath("servers")
	sentinel := filepath.Join(root, ".uid-migrated-v2")
	if _, err := os.Stat(sentinel); err == nil {
		return
	}
	count := 0
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == root || path == sentinel {
			return err
		}
		st, err := os.Lstat(path)
		if err != nil {
			return nil
		}
		sys, ok := st.Sys().(*syscall.Stat_t)
		if !ok {
			return nil
		}
		uid := sys.Uid
		gid := sys.Gid
		// Only fix entries not already owned by the data uid.
		if uid == runtime.ContainerDataUID && gid == runtime.ContainerDataGID {
			return nil
		}
		if err := os.Lchown(path, runtime.ContainerDataUID, runtime.ContainerDataGID); err != nil {
			return nil // best effort per file
		}
		count++
		return nil
	})
	if err != nil {
		slog.Warn("server ownership migration walk failed", "err", err)
		return
	}
	if err := os.WriteFile(sentinel, []byte("done\n"), 0o644); err != nil {
		slog.Warn("server ownership migration sentinel failed", "err", err)
		return
	}
	if count > 0 {
		slog.Info("normalized server data ownership to container uid", "files", count, "uid", runtime.ContainerDataUID)
	}
}
