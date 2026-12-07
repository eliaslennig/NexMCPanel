// Package config loads NEX service configuration from the environment.
package config

import (
	"os"
	"strings"
	"time"
)

// Config holds process configuration.
type Config struct {
	// Addr is the HTTP listen address, e.g. ":8080".
	Addr string
	// DatabaseURL is the PostgreSQL connection string.
	DatabaseURL string
	// RegistrationOpen controls whether new accounts may self-register.
	RegistrationOpen bool
	// SecureCookies marks session cookies Secure (set behind HTTPS).
	SecureCookies bool
	// PublicURL is the externally reachable base URL of the panel/API,
	// used for agent websocket URLs in enrollment instructions.
	PublicURL string
	// AgentDataDirHint is shown to admins as the suggested agent data dir.
	AgentDataDirHint string
	// LogLevel is slog level name.
	LogLevel string
	// AdminEmail promotes the matching user to platform admin on startup.
	AdminEmail string
	// ReleasesDir is the self-hosted release repository used by the
	// in-panel updater (manifest.json + per-version artifacts).
	ReleasesDir string
	// ReleasesURL is the public base URL of the website release mirror
	// (e.g. https://nexmcpanel.xyz/releases). When set, the updater fetches
	// manifests and artifacts from there; "local" disables remote mode.
	ReleasesURL string
	// PanelDir is the directory the web server serves the panel UI from.
	PanelDir string
	// AutoUpdate periodically checks the release source and applies newer
	// versions without manual intervention.
	AutoUpdate         bool
	AutoUpdateInterval time.Duration
}

// Load reads configuration from environment variables with dev-friendly defaults.
func Load() *Config {
	return &Config{
		Addr:               envOr("NEX_ADDR", ":8080"),
		DatabaseURL:        envOr("NEX_DATABASE_URL", "postgres://nex:nex@localhost:5432/nex?sslmode=disable"),
		RegistrationOpen:   envBool("NEX_REGISTRATION_OPEN", true),
		SecureCookies:      envBool("NEX_SECURE_COOKIES", false),
		PublicURL:          envOr("NEX_PUBLIC_URL", "ws://localhost:8080"),
		AgentDataDirHint:   envOr("NEX_AGENT_DATA_DIR", "/var/lib/nex"),
		LogLevel:           envOr("NEX_LOG_LEVEL", "info"),
		AdminEmail:         envOr("NEX_ADMIN_EMAIL", ""),
		ReleasesDir:        envOr("NEX_RELEASES_DIR", "/opt/nex/releases"),
		ReleasesURL:        envOr("NEX_RELEASES_URL", "https://nexmcpanel.xyz/releases"),
		PanelDir:           envOr("NEX_PANEL_DIR", "/opt/nex/panel"),
		AutoUpdate:         envOr("NEX_AUTO_UPDATE", "1") != "0",
		AutoUpdateInterval: envDuration("NEX_AUTO_UPDATE_INTERVAL", time.Minute),
	}
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envDuration(key string, def time.Duration) time.Duration {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if d, err := time.ParseDuration(v); err == nil && d > 0 {
			return d
		}
	}
	return def
}

func envBool(key string, def bool) bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	if v == "" {
		return def
	}
	return v == "1" || v == "true" || v == "yes" || v == "on"
}
