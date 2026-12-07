//go:build !linux

package main

import "syscall"

func detachedAttr() *syscall.SysProcAttr { return nil }
