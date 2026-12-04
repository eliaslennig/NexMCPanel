//go:build linux || freebsd || darwin

package agent

import "golang.org/x/sys/unix"

func diskUsage(path string) (total, used int64) {
	var st unix.Statfs_t
	if err := unix.Statfs(path, &st); err != nil {
		return 0, 0
	}
	bsize := int64(st.Bsize)
	total = int64(st.Blocks) * bsize
	free := int64(st.Bavail) * bsize
	return total, total - free
}
