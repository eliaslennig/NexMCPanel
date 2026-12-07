package nexruntime

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

// stateFile is the on-disk lifecycle record for one container. It is the
// source of truth for Inspect and survives agent restarts; the shim
// updates it when the container exits.
type stateFile struct {
	Name       string    `json:"name"`
	ServerID   string    `json:"server_id"`
	Image      string    `json:"image"`
	Status     string    `json:"status"` // created|running|exited
	ExitCode   int       `json:"exit_code"`
	StartedAt  time.Time `json:"started_at,omitempty"`
	FinishedAt time.Time `json:"finished_at,omitempty"`
}

func (d *DriverImpl) statePath(name string) string {
	return filepath.Join(d.root, "containers", name, "state.json")
}

func (d *DriverImpl) readState(name string) (*stateFile, error) {
	b, err := os.ReadFile(d.statePath(name))
	if err != nil {
		return nil, err
	}
	var s stateFile
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, err
	}
	return &s, nil
}

func (d *DriverImpl) writeState(s *stateFile) error {
	p := d.statePath(s.Name)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(p, b, 0o644)
}
