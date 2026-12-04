# NexMCPanel

NexMCPanel is an independent, open-source **Minecraft server management
platform** — your own Pterodactyl-style panel purpose-built for Minecraft.

It manages, deploys, monitors, and controls Minecraft servers across one or
more hosting nodes (VPS, dedicated servers, home machines with Docker).

## Supported server types

| Category | Flavors |
|---|---|
| Vanilla / hybrid | Minecraft Java, Paper, Purpur, Folia, Fabric, Forge, NeoForge, Spigot, Quilt |
| Bedrock | Minecraft Bedrock |
| Proxies (for networks) | Velocity, Waterfall, Travertine, BungeeCord |

Every flavor supports **version selection** — install `latest` or any specific
version (e.g. `1.21.4`). The create-server dialog lists all versions that are
actually available upstream for the chosen type.

## Features

- **Live console** with Minecraft `§` color-code and ANSI rendering, command
  history, and quick-command buttons (say/op/whitelist/save-all/…)
- **Players tab** — manage `ops.json` and `whitelist.json` with Mojang UUID
  resolution (offline-mode fallback)
- **Files** — browse, edit, upload, download inside the server directory only
- **Backups** — real `.tar.gz` snapshots with checksums, restore, retention
- **Live stats** — CPU/memory gauges with history sparklines per server and node
- **Templates** — 14 Minecraft server types, all versioned via real upstream
  APIs (Mojang, PaperMC Fill, PurpurMC, Fabric meta, project Maven, GitHub)
- **Nodes** — one-click enrollment with a downloadable Debian install script
- **Jobs** — persistent DB-backed queue with progress reporting

## Architecture

```
apps/panel        React + TypeScript + Vite + Tailwind panel (dark/light UI)
cmd/nex-api       Control plane: REST API /api/v1, sessions, orgs, node hub
cmd/nex-agent     Node agent: dials out to the API over WebSocket, executes jobs
cmd/nex-scheduler Persistent job dispatcher + maintenance reaper
cmd/nex-cli       Small admin CLI client
internal/         Go packages: auth, organizations, nodes, jobs, files, runtime…
pkg/agentprotocol Wire protocol shared by API and agent
migrations/       PostgreSQL schema migrations (embedded)
api/openapi.yaml  API documentation
deploy/           Dockerfiles + docker-compose for dev/self-hosting
docs/             Architecture, Debian install, agent install, dev guide
```

Data flow: the browser talks to `nex-api` over HTTPS/REST + WebSockets. Each
node runs `nex-agent`, which opens an **outbound** WebSocket to
`/api/v1/agent/connect`, authenticated with a per-node token. Jobs (install,
start/stop/restart, backups, file ops) are persisted in PostgreSQL and claimed
by `nex-scheduler`, which forwards them to the right agent. The agent executes
them through an OCI runtime (Docker) with unprivileged containers and reports
status, console output, and metrics back over the socket.

## Quick start (development)

See [docs/development.md](docs/development.md). In short:

```bash
# PostgreSQL (any recent version), then:
export NEX_DATABASE_URL=postgres://user:pass@localhost:5432/nex?sslmode=disable
./bin/nex-api          # serves API on :8080, applies migrations
./bin/nex-agent ...    # on each node, see Nodes → Enroll in the panel
cd apps/panel && npm install && npm run dev   # panel on :5173
```

The first registered account becomes the platform admin; afterwards only
admins can create further user accounts.

## Production on Debian

See [docs/debian.md](docs/debian.md). The fastest path is the one-shot
installer `deploy/install.sh`: it installs PostgreSQL + Docker, sets up
systemd units for `nex-api` and `nex-scheduler`, creates the first admin
account and enrolls the machine itself as a node — no manual steps.
