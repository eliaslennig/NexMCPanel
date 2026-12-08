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
    `minecraft_java`, `java_container`, `download` (https-only),
    `write_file`, `mkdir`).
  - `server.start|stop|restart|kill|delete` — container lifecycle via the runtime driver.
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

### Runtime driver (`internal/runtime` + `internal/nexruntime`)

- `Driver` interface (`internal/runtime/types.go`): create/start/stop/kill/
  remove/inspect/logs/stdin/stats.
- **NexRuntime** (`internal/nexruntime`) is the only driver — our own
  container runtime, no Docker:
  - OCI registry client: Docker Hub / GHCR token auth, manifest + index
    resolution, verified blob CAS store under `<runtime>/images/`.
  - Per-container OCI bundle (`config.json`) + overlayfs rootfs assembled by
    `nex-shim` immediately before `runc run`.
  - `nex-shim` supervises each container: mounts the overlay, runs `runc`,
    serves the console FIFO, tails logs, records exit codes in `state.json` —
    containers survive agent restarts.
  - cgroup v2 stats (`memory.current`, `cpu.stat`) for live metrics.
- Containers run with all capabilities dropped + `no-new-privileges`, memory
  + CPU limits, a default seccomp blocklist, and their own network namespace:
  a /30 veth pair, outbound masquerade and DNAT-published ports.
- (A user namespace was evaluated and rejected: the overlay rootfs is
  mounted by nex-shim in the init userns and runc cannot remount-private
  a foreign-owned mount inside a child userns.)
- Server processes run as container uid 1000 (host uid 1001000) — the data
  dir owner — never as root.
- Container-to-container or host-to-container links must use a host IP
  (e.g. the node's LAN/public IP), not `127.0.0.1`: each container has its
  own loopback. Host-local access to published ports still works via the
  OUTPUT/lo DNAT hairpin.
- Server data lives under `<data-dir>/servers/<uuid>`; runtime state under
  `<data-dir>/runtime/`; backups under `<data-dir>/backups/<uuid>.tar.gz`.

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
- Agent restart: it reconnects and re-adopts running containers from
  `state.json` on disk (nex-shim keeps them alive independently).
- Scheduler restart: `Claim` requeues stale `claimed`/`running` locks.
- Job dispatch is at-least-once; job types are idempotent where practical
  (create removes any previous container with the same name; install
  overwrites artifacts).

## Wire protocol

JSON envelopes `{type, id, payload}` over a single WSS per agent. Message
catalog in `pkg/agentprotocol`. All agent→API messages are untrusted input and
validated before use; the API→agent direction only sends typed, prevalidated
jobs — the agent never accepts raw shell commands.
