package api

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/internal/config"
	"github.com/eliaslennig/NexMCPanel/internal/nodes"
)

// deps carries shared handler dependencies.
type deps struct {
	pool     *pgxpool.Pool
	cfg      *config.Config
	sessions *auth.SessionStore
	hub      *nodes.Hub
}

// NewRouter builds the full HTTP router for nex-api.
func NewRouter(pool *pgxpool.Pool, cfg *config.Config, sessions *auth.SessionStore, hub *nodes.Hub) http.Handler {
	d := &deps{pool: pool, cfg: cfg, sessions: sessions, hub: hub}

	// Wire agent job results into DB state.
	nodes.JobResultHandler = d.applyJobResult
	d.installStatusHook() // webhooks + auto-restart re-arm on status changes

	// Periodic self-update from the configured release source.
	d.startAutoUpdater()

	// Scheduled restarts + plugin auto-updates.
	d.startServerOpsLoop()

	// If the previous run drained game servers for an update and then
	// restarted nex-api, bring them back up now that we're healthy again.
	go func() {
		time.Sleep(5 * time.Second)
		d.restorePendingServers()
	}()

	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Recoverer)
	// chi's Timeout kills hijacked websocket connections after the deadline,
	// so websocket upgrades bypass it entirely.
	httpTimeout := middleware.Timeout(60 * time.Second)
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			if strings.EqualFold(req.Header.Get("Upgrade"), "websocket") {
				next.ServeHTTP(w, req)
				return
			}
			httpTimeout(next).ServeHTTP(w, req)
		})
	})
	r.Use(securityHeaders)
	r.Use(d.sessions.Middleware(cfg.SecureCookies))

	// CORS for the Vite dev server (credentials required for cookies).
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			origin := req.Header.Get("Origin")
			if origin == "http://localhost:5173" || origin == "http://127.0.0.1:5173" {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Access-Control-Allow-Credentials", "true")
				w.Header().Set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type,Authorization")
			}
			if req.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, req)
		})
	})

	// Health (unauthenticated).
	r.Get("/healthz", d.handleHealth)
	r.Get("/api/v1/health", d.handleHealth)

	// First-run setup status (public).
	r.Get("/api/v1/setup", d.handleSetupStatus)

	// Agent websocket + artifact download (node-token auth inside handlers).
	r.Get("/api/v1/agent/connect", d.handleAgentConnect)
	r.Get("/api/v1/agent/download/{component}", d.handleAgentDownload)

	r.Route("/api/v1", func(r chi.Router) {
		// Public auth endpoints (rate limited).
		r.Group(func(r chi.Router) {
			r.Use(rateLimit("auth", 10, time.Minute))
			r.Post("/auth/register", d.handleRegister)
			r.Post("/auth/login", d.handleLogin)
		})
		r.Post("/auth/logout", d.handleLogout)

		// Everything below requires authentication.
		r.Group(func(r chi.Router) {
			r.Use(auth.RequireAuth)

			// Identity
			r.Get("/me", d.handleMe)
			r.Patch("/me", d.handleUpdateProfile)

			// API tokens
			r.Get("/tokens", d.handleListTokens)
			r.Post("/tokens", d.handleCreateToken)
			r.Delete("/tokens/{id}", d.handleRevokeToken)

			// Dashboard
			r.Get("/dashboard", d.handleDashboard)

			// System version + self-hosted updates
			r.Get("/system/version", d.handleSystemVersion)
			r.Get("/updates", d.handleUpdatesStatus)
			r.Get("/updates/download/{component}", d.handleUpdateDownload)
			r.Post("/updates/apply/{component}", d.handleApplyUpdate)
			r.Post("/updates/rollback/{component}", d.handleRollbackUpdate)
			r.Post("/nodes/{id}/agent-update", d.handleNodeAgentUpdate)

			// User accounts + per-server access (admin only)
			r.Get("/users", d.handleListUsers)
			r.Post("/users", d.handleCreateUser)
			r.Patch("/users/{id}", d.handleUpdateUser)
			r.Delete("/users/{id}", d.handleDeleteUser)
			r.Get("/users/{id}/servers", d.handleUserServerAccess)
			r.Put("/users/{id}/servers/{serverId}", d.handleGrantServerAccess)
			r.Delete("/users/{id}/servers/{serverId}", d.handleRevokeServerAccess)

			// Nodes
			r.Get("/nodes", d.handleListNodes)
			r.Post("/nodes", d.handleCreateNode)
			r.Get("/nodes/{id}", d.handleGetNode)
			r.Get("/nodes/{id}/stats", d.handleNodeStats)
			r.Delete("/nodes/{id}", d.handleDeleteNode)
			r.Post("/nodes/{id}/token", d.handleRotateNodeToken)

			// Templates
			r.Get("/templates", d.handleListTemplates)
			r.Get("/templates/{id}/versions", d.handleTemplateVersions)

			// Player lookup (Mojang username -> UUID, offline fallback)
			r.Get("/lookup/player", d.handlePlayerLookup)

			// Servers
			r.Get("/servers", d.handleListServers)
			r.Post("/servers", d.handleCreateServer)
			r.Get("/servers/{id}", d.handleGetServer)
			r.Get("/servers/{id}/stats", d.handleServerStats)
			r.Patch("/servers/{id}", d.handleUpdateServer)
			r.Delete("/servers/{id}", d.handleDeleteServer)
			r.Post("/servers/{id}/start", func(w http.ResponseWriter, r *http.Request) { d.handleLifecycle(w, r, "start") })
			r.Post("/servers/{id}/stop", func(w http.ResponseWriter, r *http.Request) { d.handleLifecycle(w, r, "stop") })
			r.Post("/servers/{id}/restart", func(w http.ResponseWriter, r *http.Request) { d.handleLifecycle(w, r, "restart") })
			r.Post("/servers/{id}/kill", func(w http.ResponseWriter, r *http.Request) { d.handleLifecycle(w, r, "kill") })

			// Console
			r.Get("/servers/{id}/console", d.handleConsoleWS)

			// Files
			r.Get("/servers/{id}/files", func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("path") != "" && isFilePath(r) {
					d.handleFileOp(w, r, "read")
				} else {
					d.handleFileOp(w, r, "list")
				}
			})
			r.Put("/servers/{id}/files", func(w http.ResponseWriter, r *http.Request) { d.handleFileOp(w, r, "write") })
			r.Post("/servers/{id}/files/mkdir", func(w http.ResponseWriter, r *http.Request) { d.handleFileOp(w, r, "mkdir") })
			r.Post("/servers/{id}/files/rename", func(w http.ResponseWriter, r *http.Request) { d.handleFileOp(w, r, "rename") })
			r.Delete("/servers/{id}/files", func(w http.ResponseWriter, r *http.Request) { d.handleFileOp(w, r, "delete") })
			r.Get("/servers/{id}/files/search", d.handleFileSearch)

			// Modrinth plugin/mod browser + installer
			r.Get("/modrinth/search", d.handleModrinthSearch)
			r.Get("/modrinth/versions", d.handleModrinthVersions)
			r.Post("/servers/{id}/plugins/install", d.handleModrinthInstall)
			r.Get("/servers/{id}/plugins/updates", d.handlePluginUpdates)
			r.Post("/servers/{id}/plugins/update", d.handlePluginUpdate)
			r.Post("/servers/{id}/icon", d.handleServerIconUpload)

			// Backups
			r.Get("/servers/{id}/backups", d.handleListBackups)
			r.Post("/servers/{id}/backups", d.handleCreateBackup)
			r.Post("/backups/{backupId}/restore", d.handleRestoreBackup)
			r.Delete("/backups/{backupId}", d.handleDeleteBackup)
			r.Get("/backups/{backupId}/download", d.handleDownloadBackup)

			// Jobs
			r.Get("/jobs", d.handleListJobs)
			r.Get("/jobs/{id}", d.handleGetJob)

			// Audit
			r.Get("/audit", d.handleListAudit)
		})
	})

	return r
}

// isFilePath decides list vs read for GET /files: paths ending in a known
// file-ish query (?file=1) or with ?read=1 force read mode.
func isFilePath(r *http.Request) bool {
	return r.URL.Query().Get("read") == "1" || r.URL.Query().Get("download") == "1"
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

// rateLimit is a simple in-memory per-IP fixed-window limiter.
func rateLimit(name string, limit int, window time.Duration) func(http.Handler) http.Handler {
	type bucket struct {
		count int
		reset time.Time
	}
	var mu sync.Mutex
	buckets := map[string]*bucket{}
	go func() {
		// Periodically evict stale buckets to bound memory.
		t := time.NewTicker(10 * window)
		defer t.Stop()
		for range t.C {
			mu.Lock()
			now := time.Now()
			for k, b := range buckets {
				if now.After(b.reset) {
					delete(buckets, k)
				}
			}
			mu.Unlock()
		}
	}()
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ip, _, err := net.SplitHostPort(r.RemoteAddr)
			if err != nil {
				ip = r.RemoteAddr
			}
			key := name + ":" + ip
			mu.Lock()
			b, ok := buckets[key]
			now := time.Now()
			if !ok || now.After(b.reset) {
				b = &bucket{reset: now.Add(window)}
				buckets[key] = b
			}
			b.count++
			over := b.count > limit
			mu.Unlock()
			if over {
				w.Header().Set("Retry-After", "60")
				WriteError(w, http.StatusTooManyRequests, "rate limit exceeded")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
