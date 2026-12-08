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

// migrateServerOwnership re-owns legacy root-owned server data to the
// dedicated container data uid (runtime.ContainerDataUID). Before the
// userns change, containers ran as root and every world/plugin file is
// host-root-owned; without this the new unprivileged uid couldn't write.
// Runs once (sentinel file) in the background at agent start.
func (a *Agent) migrateServerOwnership() {
	root := a.dataPath("servers")
	sentinel := filepath.Join(root, ".uid-migrated")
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
		// Only fix root-owned leftovers; already-migrated entries skip.
		if uid != 0 && gid != 0 {
			return nil
		}
		if uid == 0 {
			uid = runtime.ContainerDataUID
		}
		if gid == 0 {
			gid = runtime.ContainerDataGID
		}
		if err := os.Lchown(path, int(uid), int(gid)); err != nil {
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
		slog.Info("migrated server data ownership to container uid", "files", count, "uid", runtime.ContainerDataUID)
	}
}
