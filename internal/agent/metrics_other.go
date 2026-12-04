//go:build !linux && !freebsd && !darwin

package agent

func diskUsage(path string) (total, used int64) { return 0, 0 }
