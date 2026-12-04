// nex-scheduler runs the persistent job dispatcher and maintenance reaper.
// It is a separate binary so the API stays responsive and scheduling can be
// scaled/restarted independently.
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/eliaslennig/NexMCPanel/internal/config"
	"github.com/eliaslennig/NexMCPanel/internal/db"
	"github.com/eliaslennig/NexMCPanel/internal/nodes"
	"github.com/eliaslennig/NexMCPanel/internal/scheduler"
)

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, nil)))
	cfg := config.Load()
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		slog.Error("database connection failed", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	hub := nodes.NewHub(pool)
	slog.Info("nex-scheduler started")
	scheduler.Run(ctx, pool, hub)
}
