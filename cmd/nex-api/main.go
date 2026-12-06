// nex-api is the NEX control plane: REST API, panel backend, and the hub that
// brokers communication with node agents.
package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/api"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/internal/config"
	"github.com/eliaslennig/NexMCPanel/internal/db"
	"github.com/eliaslennig/NexMCPanel/internal/migrate"
	"github.com/eliaslennig/NexMCPanel/internal/nodes"
	"github.com/eliaslennig/NexMCPanel/internal/scheduler"
)

// version is stamped at build time: -ldflags "-X main.version=vX.Y.Z".
var version = "dev"

func main() {
	var (
		// The dispatcher must share this process's agent hub: agent WebSocket
		// connections live here, so a separate nex-scheduler process would see
		// every node as offline and never dispatch jobs. On by default;
		// disable with -scheduler=false or NEX_EMBED_SCHEDULER=0.
		withScheduler = flag.Bool("scheduler", envOr("NEX_EMBED_SCHEDULER", "1") != "0", "run the job dispatcher in-process (required: it shares the agent connection hub)")
	)
	flag.Parse()

	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(log)
	api.Version = version

	cfg := config.Load()
	ctx := context.Background()

	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		slog.Error("database connection failed", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := migrate.Run(ctx, pool); err != nil {
		slog.Error("migrations failed", "err", err)
		os.Exit(1)
	}
	slog.Info("migrations applied")

	// Optional bootstrap: promote a user to platform admin.
	if cfg.AdminEmail != "" {
		tag, err := pool.Exec(ctx,
			`UPDATE users SET is_admin=TRUE WHERE lower(email)=lower($1)`, cfg.AdminEmail)
		if err != nil {
			slog.Warn("admin bootstrap failed", "err", err)
		} else if tag.RowsAffected() == 0 {
			slog.Warn("NEX_ADMIN_EMAIL set but no matching user", "email", cfg.AdminEmail)
		} else {
			slog.Info("promoted user to admin", "email", cfg.AdminEmail)
		}
	}

	sessions := auth.NewSessionStore(pool)
	hub := nodes.NewHub(pool)
	api.StartBackupScheduler(ctx, pool)

	if *withScheduler {
		go scheduler.Run(ctx, pool, hub)
		slog.Info("embedded scheduler enabled")
	}

	handler := api.NewRouter(pool, cfg, sessions, hub)
	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		slog.Info("nex-api listening", "addr", cfg.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server error", "err", err)
			os.Exit(1)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	slog.Info("shutting down")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
