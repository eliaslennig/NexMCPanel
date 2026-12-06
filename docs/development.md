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
6. Console tab shows live logs once the container runs (needs Docker).

## Conventions

- Go: stdlib-first; chi for routing; pgx/v5 for Postgres; coder/websocket.
- Errors returned to clients are structured: `{"error": "...", "details": "..."}`.
- All timestamps are `timestamptz` in UTC.
- Migrations are numbered `NNNN_name.sql`, embedded via `migrations` package.
- New agent message types must be added to `pkg/agentprotocol` and handled on
  both sides.

## Self-hosted releases

Releases are distributed from the panel host (`/opt/nex/releases`) and mirrored
on the website under `/releases` (static files in `apps/site/public/releases`).

- `deploy/release.sh <version>` builds linux binaries + panel dist + tarball.
- `deploy/publish.sh <version> <srcdir>` (on the panel host) stages artifacts,
  writes the SHA-256 manifest and flips `latest`.
- The panel's **Settings → Updates** tab applies `nex-api`, `nex-agent` and the
  panel UI in place with `.bak` rollback; **Nodes → Update agent** pushes
  self-updates to remote agents via the `agent.update` job.
- `install.sh` supports `--release-base <url>`; the website serves
  `<base>/install.sh`, `<base>/latest` and `<base>/<version>/nex-<version>.tar.gz`.
