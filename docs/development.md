# Development guide

## Layout

See the root `README.md` for the monorepo map.

## Backend

```bash
export PATH=$PATH:/usr/local/go/bin   # or your Go install
export NEX_DATABASE_URL='postgres://nex:nexpass@localhost:5432/nex?sslmode=disable'

# Build everything
go build ./...

# Run control plane (auto-migrates; embeds scheduler with NEX_EMBED_SCHEDULER=1)
NEX_EMBED_SCHEDULER=1 go run ./cmd/nex-api

# Or run components separately
go run ./cmd/nex-api &
go run ./cmd/nex-scheduler &
```

## Frontend

```bash
cd apps/panel
npm install
npm run dev      # http://localhost:5173, proxies /api -> :8080
npm run build    # production build to dist/
```

## Tests

```bash
go test ./...        # unit tests (no DB required)
go vet ./...
gofmt -l .
```

DB-backed integration tests are a TODO; the schema is exercised end-to-end by
the dev workflow below.

## Dev workflow checklist (verified)

1. Start Postgres, create `nex` DB.
2. `NEX_EMBED_SCHEDULER=1 go run ./cmd/nex-api`
3. Register at `http://localhost:5173/register`.
4. Nodes → Add node → run `nex-agent` locally with the issued token.
5. Servers → New server (Minecraft template) → watch install job in Activity.
6. Console tab shows live logs once the container runs (needs `runc` and a
   root agent — NexRuntime, no Docker).

## Conventions

- Go: stdlib-first; chi for routing; pgx/v5 for Postgres; coder/websocket.
- Errors returned to clients are structured: `{"error": "...", "details": "..."}`.
- All timestamps are `timestamptz` in UTC.
- Migrations are numbered `NNNN_name.sql`, embedded via `migrations` package.
- New agent message types must be added to `pkg/agentprotocol` and handled on
  both sides.

## Self-hosted releases

Releases are published to the website mirror (`apps/site/public/releases`,
served at `https://nexmcpanel.xyz/releases`) and optionally mirrored into the
panel host's local repo (`/opt/nex/releases`) as offline fallback.

- `deploy/release.sh <version>` builds linux binaries + panel dist + tarball.
- `deploy/site-release.sh <version> release/` populates
  `apps/site/public/releases/<version>/` (binaries, `panel.tar.gz`,
  `manifest.json` with SHA-256, bundle) and flips `latest`; commit + push and
  Vercel deploys it.
- `deploy/publish.sh <version> <srcdir>` (on the panel host) stages the same
  artifacts into `/opt/nex/releases` for the local fallback.

### Auto-updater

`nex-api` runs a background loop (first check ~90s after boot, then every
`NEX_AUTO_UPDATE_INTERVAL`, default `2m`) that compares the running version
against the release source (`NEX_RELEASES_URL`, default the website mirror;
`local` disables remote mode, `NEX_AUTO_UPDATE=0` disables entirely). When a
newer release exists it downloads + verifies artifacts and applies
`nex-agent` → `panel` → `nex-api` automatically with `.bak` rollback backups.

Before updates that restart services, running game servers on the affected
node are gracefully stopped (`server.stop` jobs, up to ~4 min wait) and
restarted afterwards: host servers via `/opt/nex/pending-server-restart.json`
consumed by the `nex-api` boot hook (plus a 60s safety timer), node-agent
updates via a delayed `server.start` enqueue. See `internal/api/server_drain.go`.
Panel-only updates never drain.

Manual control lives on the admin-only **Updates** page (`/updates`):
installed vs. latest version, auto-updater status and an **Update all**
button that polls until the new version reports back. **Nodes →
Update agent** pushes self-updates to remote agents via the `agent.update`
job (agents download the public binary straight from the website and verify
SHA-256 themselves).

### Privileged apply helper

File swaps and restarts run through `/usr/local/sbin/nex-apply` (root-owned,
installed by `install.sh`), invoked via passwordless sudo so updates work
regardless of directory ownership. sudo is scoped to exactly that helper and
`systemctl restart nex-api.service|nex-agent.service`; the systemd unit
deliberately omits `NoNewPrivileges` for this reason.

- `install.sh` supports `--release-base <url>`; the website serves
  `<base>/install.sh`, `<base>/nex-apply.sh`, `<base>/latest` and
  `<base>/<version>/…` artifacts.
