# NEX Architecture

## Components

### nex-api (control plane)

- REST API under `/api/v1` (see `api/openapi.yaml`).
- Session auth (cookie) + API token auth (Bearer).
- Organization/membership RBAC enforced server-side.
- **Node hub** (`internal/nodes`): holds live WebSocket connections to agents,
  routes jobs, file requests, console stdin, and fans out log/status events.
- Enqueues all mutating operations as rows in `jobs`; never executes them
  itself.

### nex-agent (node)

- Dials **outbound** WSS to `/api/v1/agent/connect` with `Authorization: Bearer
  <node-token>` + `X-Nex-Node: <uuid>`. No inbound ports required.
- Sends `hello` (capabilities, OS/arch, resources) then `heartbeat` every 15s.
- Receives typed `job` messages and executes them:
  - `server.install` — runs template install steps (validated types only:
    `minecraft_java`, `download` (https-only), `write_file`, `mkdir`).
  - `server.start|stop|restart|kill|delete` — Docker lifecycle via the runtime driver.
  - `backup.create|restore` — tar.gz snapshots with SHA-256.
- Streams container logs as `log` messages; reports container state changes as
  `server_status`.
- Answers synchronous `fs` requests (list/read/write/delete/mkdir/rename/stat)
  confined to the server directory.

### nex-scheduler

- Polls `jobs` for `queued` rows, atomically claims them (`FOR UPDATE SKIP
  LOCKED`), pushes them to the node's agent over the hub, marks them `running`.
- Requeues jobs whose node is offline (without consuming attempts).
- Reaper: fails jobs stuck `running` > 15 min or with exhausted attempts.
- Runs as a separate binary; `NEX_EMBED_SCHEDULER=1` embeds it in nex-api for dev.

### Runtime driver (`internal/runtime`)

- `Driver` interface over the Docker CLI: create/start/stop/kill/remove/
  inspect/logs/stdin-attach.
- Containers: `--user 1000:1000`, `--cap-drop ALL`, `no-new-privileges`,
  memory + CPU limits, bind-mounted server dir, `--restart unless-stopped`.
- Server data lives under `<data-dir>/servers/<uuid>`; backups under
  `<data-dir>/backups/<uuid>.tar.gz`.

## Data model (Postgres)

`users`, `sessions`, `api_tokens`, `organizations`, `memberships`, `nodes`,
`templates`, `servers`, `jobs`, `backups`, `audit_events` — see
`migrations/0001_init.sql`. Migrations are embedded and applied transactionally
at startup.

## State machine

`servers.status`: `installing → starting → running → stopping → stopped`, plus
`crashed` and `error`. Lifecycle endpoints perform an optimistic conditional
UPDATE so conflicting actions (e.g. start while starting) return 409.

## Failure recovery

- API restart: sessions persist; agents reconnect automatically (exponential
  backoff); in-flight jobs stay `running` until the agent reports or the
  scheduler reaper fails them after 15 min.
- Agent restart: it reconnects and re-receives state via heartbeats; running
  containers keep running (Docker `--restart unless-stopped`).
- Scheduler restart: `Claim` requeues stale `claimed`/`running` locks.
- Job dispatch is at-least-once; job types are idempotent where practical
  (create uses `docker create` after `rm -f`; install overwrites artifacts).

## Wire protocol

JSON envelopes `{type, id, payload}` over a single WSS per agent. Message
catalog in `pkg/agentprotocol`. All agent→API messages are untrusted input and
validated before use; the API→agent direction only sends typed, prevalidated
jobs — the agent never accepts raw shell commands.
