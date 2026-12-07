//go:build linux

package main

import (
	"encoding/json"
	"fmt"
	"os"

	"golang.org/x/sys/unix"
)

// mountOverlay mounts the container rootfs overlay described by mount.json.
// Returns an unmount function.
func mountOverlay(dir string) (func(), error) {
	b, err := os.ReadFile(dir + "/mount.json")
	if err != nil {
		return nil, err
	}
	var m struct {
		Lowerdir string `json:"lowerdir"`
		Upperdir string `json:"upperdir"`
		Workdir  string `json:"workdir"`
		Target   string `json:"target"`
	}
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	opts := fmt.Sprintf("lowerdir=%s,upperdir=%s,workdir=%s", m.Lowerdir, m.Upperdir, m.Workdir)
	// A previous shim may have died leaving the overlay mounted (mounts
	// live in the service's mount namespace, not the shim's). Detach any
	// stale mount before stacking a fresh one.
	_ = unix.Unmount(m.Target, unix.MNT_DETACH)
	if err := unix.Mount("overlay", m.Target, "overlay", 0, opts); err != nil {
		return nil, fmt.Errorf("overlay mount: %w", err)
	}
	return func() { _ = unix.Unmount(m.Target, unix.MNT_DETACH) }, nil
}
