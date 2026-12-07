//go:build linux || darwin

package agent

import (
	"os"
	"syscall"
)

// dirOwnerIDs returns the uid/gid owning dir.
func dirOwnerIDs(dir string) (uint32, uint32, bool) {
	st, err := os.Stat(dir)
	if err != nil {
		return 0, 0, false
	}
	sys, ok := st.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, 0, false
	}
	return sys.Uid, sys.Gid, true
}
