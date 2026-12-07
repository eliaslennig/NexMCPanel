//go:build !linux && !darwin

package agent

// dirOwnerIDs is unsupported off-Unix; callers fall back to the agent uid.
func dirOwnerIDs(dir string) (uint32, uint32, bool) {
	return 0, 0, false
}
