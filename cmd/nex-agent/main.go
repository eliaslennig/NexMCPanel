// nex-agent runs on each hosting node, connecting outbound to the NEX
// control plane to receive authorized jobs and report status.
package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"os"

	"github.com/eliaslennig/NexMCPanel/internal/agent"
)

// version is stamped at build time: -ldflags "-X main.version=vX.Y.Z".
var version = "dev"

func main() {
	var (
		apiURL  = flag.String("api", envOr("NEX_API_URL", "ws://localhost:8080/api/v1/agent/connect"), "control plane agent websocket URL")
		nodeID  = flag.String("node-id", envOr("NEX_NODE_ID", ""), "node ID assigned by the panel")
		token   = flag.String("token", envOr("NEX_NODE_TOKEN", ""), "node enrollment token")
		dataDir = flag.String("data-dir", envOr("NEX_DATA_DIR", "/var/lib/nex"), "root directory for server data and backups")
		docker  = flag.String("docker", envOr("NEX_DOCKER_BIN", ""), "docker binary path (default: PATH lookup)")
		rt      = flag.String("runtime", envOr("NEX_RUNTIME", "auto"), "container runtime: auto|nex|docker (auto = nex when root, else docker)")
		rtDir   = flag.String("runtime-dir", envOr("NEX_RUNTIME_DIR", ""), "nexruntime state root (default <data-dir>/runtime)")
		games   = flag.String("games", envOr("NEX_GAMES", "minecraft_java"), "comma-separated supported games")
	)
	flag.Parse()

	if *nodeID == "" || *token == "" {
		fmt.Fprintln(os.Stderr, "nex-agent: --node-id and --token are required (see docs/agent-install.md)")
		os.Exit(2)
	}

	var gameList []string
	for _, g := range splitCSV(*games) {
		if g != "" {
			gameList = append(gameList, g)
		}
	}

	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(log)

	ctx, stop := signalContext()
	defer stop()

	// Resolve the runtime. "auto" picks nex when running as root (namespaces,
	// mounts, cgroups need it) and falls back to docker otherwise — this
	// keeps pre-existing unprivileged agent installs working after an
	// in-place binary update that predates the NEX_RUNTIME env var.
	runtimeName := *rt
	switch runtimeName {
	case "auto":
		if os.Geteuid() == 0 {
			runtimeName = "nex"
		} else {
			runtimeName = "docker"
		}
	case "nex":
		if os.Geteuid() != 0 {
			fmt.Fprintln(os.Stderr, "nex-agent: NEX_RUNTIME=nex requires root (namespaces, mounts, cgroups)")
			os.Exit(2)
		}
	}
	slog.Info("container runtime", "runtime", runtimeName)

	agent.Version = version
	a := agent.New(agent.Config{
		APIURL:     *apiURL,
		NodeID:     *nodeID,
		Token:      *token,
		DataDir:    *dataDir,
		DockerBin:  *docker,
		Runtime:    runtimeName,
		RuntimeDir: *rtDir,
		Games:      gameList,
	})

	sig := agent.WaitForSignals()
	go func() {
		<-sig
		slog.Info("shutting down agent")
		a.GracefulShutdown()
		stop()
	}()

	if err := a.Run(ctx); err != nil {
		slog.Error("agent exited", "err", err)
		os.Exit(1)
	}
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func splitCSV(s string) []string {
	var out []string
	start := 0
	for i := 0; i <= len(s); i++ {
		if i == len(s) || s[i] == ',' {
			out = append(out, s[start:i])
			start = i + 1
		}
	}
	return out
}

func signalContext() (context.Context, context.CancelFunc) {
	return context.WithCancel(context.Background())
}
