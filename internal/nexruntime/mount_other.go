//go:build !linux

package nexruntime

import (
	"errors"
	"os"
	"syscall"
)

func unixMount(source, target, fstype, data string) error {
	return errors.New("nexruntime: containers require Linux")
}

func unixUnmount(target string) error {
	return errors.New("nexruntime: containers require Linux")
}

func syscallMknod(path string) error {
	return errors.New("nexruntime: containers require Linux")
}

func openFIFOWriter(path string) (*os.File, error) {
	return nil, errors.New("nexruntime: containers require Linux")
}

func detachedProcAttr() *syscall.SysProcAttr { return nil }
