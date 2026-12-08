//go:build !linux

package agent

// migrateServerOwnership is a no-op off Linux (no userns/container uids).
func (a *Agent) migrateServerOwnership() {}
