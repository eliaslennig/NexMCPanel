# NEX

NEX is an independent, open-source game server management platform — an
alternative to Pterodactyl with its own architecture, API, agent, and UI.

It manages, deploys, monitors, and controls game servers across one or more
hosting nodes. 15 games are supported out of the box: **Minecraft Java &
Bedrock, Valheim, CS2, 7 Days to Die, Terraria, Palworld, Rust, ARK,
Conan Exiles, Eco, Project Zomboid, DayZ, Factorio and V Rising**. The
template system is designed for adding more.

## Architecture

```
apps/panel        React + TypeScript + Vite + Tailwind panel (dark UI)
cmd/nex-api       Control plane: REST API /api/v1, sessions, orgs, node hub
cmd/nex-agent     Node agent: dials out to the API over WebSocket, executes jobs
cmd/nex-scheduler Persistent job dispatcher + maintenance reaper
cmd/nex-cli       Small admin CLI client
internal/         Go packages: auth, organizations, nodes, jobs, files, runtime…
pkg/agentprotocol Wire protocol shared by API and agent
migrations/       PostgreSQL schema migrations (embedded)
api/openapi.yaml  API documentation
deploy/           Dockerfiles + docker-compose for dev/self-hosting
docs/             Architecture, agent install, development guide
```

Data flow: the browser talks to `nex-api` over HTTPS/REST + WebSockets. Each
node runs `nex-agent`, which opens an **outbound** WebSocket to
`/api/v1/agent/connect`, authenticated with a per-node token. Jobs (install,
start, stop, backup, …) are persisted in Postgres, claimed by `nex-scheduler`,
and pushed to the agent, which executes them through the Docker/OCI runtime and
reports results, logs, metrics, and file-operation responses back over the same
connection.

## Quick start (development)

Prerequisites: Go 1.24+, Node 20+, PostgreSQL 15+.

```bash
# 1. Database
createdb nex   # or: docker run -p 5432:5432 -e POSTGRES_PASSWORD=pg postgres:17

# 2. API + scheduler (migrations run automatically)
export NEX_DATABASE_URL='postgres://user:pass@localhost:5432/nex?sslmode=disable'
export NEX_EMBED_SCHEDULER=1   # dev convenience; or run bin/nex-scheduler separately
go run ./cmd/nex-api

# 3. Panel
cd apps/panel && npm install && npm run dev   # http://localhost:5173
```

Register an account at `/register`, create an organization (automatic), then:

1. **Nodes → Add node** — copy the one-time `agent_token`.
2. On the node machine: `nex-agent --api wss://<panel>/api/v1/agent/connect --node-id <id> --token <token>` (see `docs/agent-install.md`).
3. **Game Servers → New server** — pick a game template (Minecraft Java, Bedrock, Valheim, CS2, 7 Days to Die), node, version, memory.
4. Open the server → **Overview** for live CPU/RAM gauges, **Console** for live logs and commands (command history with ↑), **Files** for the file manager (upload/download/edit), **Backups** for snapshots.

> Container lifecycle requires Docker on the node. On machines without Docker,
> install/file/backup jobs still work; start/stop report real errors.

## Docker Compose (self-host)

```bash
cd deploy
cp .env.example .env   # set NEX_DB_PASSWORD, NEX_ADMIN_EMAIL
# build the panel first: cd ../apps/panel && npm ci && npm run build
# then serve apps/panel/dist statically or behind your reverse proxy
docker compose up -d
```

## Configuration (env)

| Variable | Default | Purpose |
|---|---|---|
| `NEX_ADDR` | `:8080` | API listen address |
| `NEX_DATABASE_URL` | local dev DSN | PostgreSQL URL |
| `NEX_REGISTRATION_OPEN` | `true` | Allow self-registration |
| `NEX_SECURE_COOKIES` | `false` | Set behind HTTPS |
| `NEX_PUBLIC_URL` | `ws://localhost:8080` | Base URL shown for agent connect |
| `NEX_ADMIN_EMAIL` | — | Promote this user to platform admin on boot |
| `NEX_EMBED_SCHEDULER` | — | Run job dispatcher inside nex-api (dev) |

## Security notes

- Passwords: bcrypt (cost 12). Sessions: opaque random tokens, SHA-256 hashed at rest, HttpOnly cookies, expiry + revocation.
- API tokens: scoped, hashed at rest, revocable, shown once.
- Authorization enforced in the API on every route via org membership roles (`viewer < member < admin < owner`) plus platform admins.
- File operations are confined to each server's directory; path traversal and symlink escapes are rejected (`internal/files`).
- Agents authenticate with per-node tokens; credentials are never exposed via the API/UI. Tokens can be rotated (disconnects the agent).
- The agent never executes arbitrary commands: jobs are typed, validated operations; file ops go through `files.Resolve`.
- Game containers run unprivileged (`--user 1000:1000`, `--cap-drop ALL`, `no-new-privileges`, memory/CPU limits).
- Rate limiting on auth endpoints; structured audit log for security-relevant actions.

## Status / roadmap

Implemented and verified locally: auth + sessions + API tokens, organizations
and roles, node enrollment + agent WebSocket channel (hello/heartbeat/job
dispatch/log streaming), persistent job queue + scheduler, Minecraft Java
install (real Mojang download), file manager, tar.gz backups with checksums,
restore (requires stopped server), live console WebSocket, dashboard, audit
log, React panel.

Not yet implemented / known gaps:

- Chunked/resumable **upload** for very large files (single-file upload works).
- Backup storage providers beyond the agent-local filesystem (interface is in place).
- Per-allocation port pools per node (single-port auto-allocation only).
- Game templates shipped: `minecraft_java` (Mojang installer) plus image-based
  profiles for `minecraft_bedrock`, `valheim`, `cs2`, `7dtd`, `terraria`,
  `palworld`, `rust`, `ark`, `conan_exiles`, `eco`, `project_zomboid`, `dayz`,
  `factorio`, `v_rising`. Community images are pulled on first start; env
  defaults configure them.
- Horizontal scaling of the agent hub (single API process owns connections).
- Frontend unit tests; API integration tests against live infra.

See `docs/` for details.
