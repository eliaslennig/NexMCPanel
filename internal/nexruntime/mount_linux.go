//go:build linux

package nexruntime

import (
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

func unixMount(source, target, fstype, data string) error {
	return unix.Mount(source, target, fstype, 0, data)
}

func unixUnmount(target string) error {
	return unix.Unmount(target, unix.MNT_DETACH)
}

func syscallMknod(path string) error {
	return unix.Mkfifo(path, 0o644)
}

// openFIFOWriter opens a FIFO for writing without blocking; fails with
// ENXIO when no reader (container stopped) is present.
func openFIFOWriter(path string) (*os.File, error) {
	return os.OpenFile(path, os.O_WRONLY|syscall.O_NONBLOCK, 0)
}

func detachedProcAttr() *syscall.SysProcAttr {
	return &syscall.SysProcAttr{Setsid: true}
}
