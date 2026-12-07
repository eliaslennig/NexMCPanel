# Installing NexMCPanel on Debian/Ubuntu

**Quick way:** run the one-shot installer — it sets up PostgreSQL, the control
plane (`nex-api` + `nex-scheduler`), systemd units, the first admin account and
enrolls the machine itself as a node:

```bash
sudo bash deploy/install.sh
# or with options:
sudo ADMIN_USER=admin ADMIN_PASS='choose-a-password' \
     PUBLIC_URL=https://panel.example.com bash deploy/install.sh
```

If the `nex-*` binaries sit next to the script (`bin/` or the script dir), they
are installed directly; otherwise they are downloaded from the release base
(`NEX_RELEASE_BASE`, default: GitHub releases — override it for self-hosting).

If a prebuilt panel (`index.html` + assets, i.e. the vite `dist/` output) sits
in a `panel/` directory next to the script, the installer additionally:

- installs **Caddy** and serves the panel (automatic HTTPS when
  `PUBLIC_URL` is a real domain; plain HTTP otherwise),
- reverse-proxies `/api/*` to `nex-api`,
- defaults `PUBLIC_URL` to `http://<public-ip>` — no domain needed, the panel
  is reachable at `http://<server-ip>` (or `PUBLIC_URL=http://<ip>:<port>` for
  a custom port).

Game servers run on **NexRuntime**, NexMCPanel's own container runtime —
their images are pulled into its own store on first start.

Options: `SKIP_NODE=1` (no local node), `SKIP_CADDY=1` (no web server),
`--release-base URL` (binary source).

### Building a release bundle

The installer understands this layout — binaries in `bin/`, panel `dist/`
output in `panel/`:

```bash
mkdir -p release/bin release/panel
for b in nex-api nex-scheduler nex-agent nex-cli; do
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -o release/bin/$b ./cmd/$b
done
(cd apps/panel && npm ci && npm run build)
cp -r apps/panel/dist/* release/panel/
tar -czf nex-$(git rev-parse --short HEAD).tar.gz -C release .
# users extract it and run: sudo bash install.sh
```

The manual guide below remains useful for custom setups (different hostnames,
multiple nodes, reverse proxies).

This guide installs the full stack on a single Debian 12+ (or Ubuntu 22.04+)
machine: PostgreSQL, the control plane (`nex-api` + `nex-scheduler`), the web
panel, and one local node (`nex-agent`) that runs your Minecraft servers in
containers on **NexRuntime** — our own runtime, no Docker required.

For multi-node setups, repeat only the **node** part on each additional
machine — the panel creates a one-click enroll token for each node.

## 1. Install prerequisites

```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates runc \
    postgresql postgresql-contrib build-essential

# Go 1.23+ (adjust version if needed)
wget https://go.dev/dl/go1.23.4.linux-amd64.tar.gz
sudo rm -rf /usr/local/go && sudo tar -C /usr/local -xzf go1.23.4.linux-amd64.tar.gz
export PATH=$PATH:/usr/local/go/bin
```

`runc` is the only runtime dependency — NexRuntime handles images, storage
and lifecycle itself. The agent must run as **root** (namespaces, mounts,
cgroups); game containers still run unprivileged inside.

## 2. Get the code and build

```bash
sudo useradd -r -m -d /opt/nex -s /usr/sbin/nologin nex || true
sudo git clone <your-repo-url> /opt/nex/src
cd /opt/nex/src
sudo -u nex /usr/local/go/bin/go build -o /opt/nex/bin/nex-api     ./cmd/nex-api
sudo -u nex /usr/local/go/bin/go build -o /opt/nex/bin/nex-scheduler ./cmd/nex-scheduler
sudo -u nex /usr/local/go/bin/go build -o /opt/nex/bin/nex-agent  ./cmd/nex-agent
sudo -u nex /usr/local/go/bin/go build -o /opt/nex/bin/nex-shim   ./cmd/nex-shim
sudo -u nex /usr/local/go/bin/go build -o /opt/nex/bin/nex-cli    ./cmd/nex-cli
sudo chown -R nex:nex /opt/nex
```

## 3. PostgreSQL

```bash
sudo -u postgres psql <<'SQL'
CREATE USER nex WITH PASSWORD 'change-me-strong';
CREATE DATABASE nex OWNER nex;
SQL
```

## 4. Panel (static build)

```bash
cd /opt/nex/src/apps/panel
sudo -u nex npm ci
sudo -u nex npm run build        # outputs dist/
```

Serve `dist/` with any static file server or reverse proxy (nginx/Caddy) and
proxy `/api` and `/api/v1/agent/connect` (WebSocket!) to `127.0.0.1:8080`.
For development you can also run `npm run dev` on `:5173`.

Example nginx snippet:

```nginx
server {
    listen 80;
    root /opt/nex/src/apps/panel/dist;
    location / {
        try_files $uri /index.html;
    }
    location /api/ {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
```

## 5. systemd units

`/etc/systemd/system/nex-api.service`:

```ini
[Unit]
Description=NexMCPanel API
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
User=nex
Environment=NEX_DATABASE_URL=postgres://nex:change-me-strong@localhost:5432/nex?sslmode=disable
Environment=NEX_ADDR=:8080
Environment=NEX_PUBLIC_URL=wss://panel.example.com
Environment=NEX_SECURE_COOKIES=1
Environment=NEX_EMBED_SCHEDULER=0
ExecStart=/opt/nex/bin/nex-api
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

`/etc/systemd/system/nex-scheduler.service`:

```ini
[Unit]
Description=NexMCPanel job scheduler
After=network-online.target postgresql.service nex-api.service

[Service]
User=nex
Environment=NEX_DATABASE_URL=postgres://nex:change-me-strong@localhost:5432/nex?sslmode=disable
ExecStart=/opt/nex/bin/nex-scheduler
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now nex-api nex-scheduler
```

## 6. Local node agent

In the panel: **Nodes → New node**. The enroll dialog shows a one-time agent
token plus a **Download install script (Debian)** button — that script installs
`runc`, the systemd unit, and starts the agent as root.

Manual equivalent:

```bash
install -m 0755 /opt/nex/bin/nex-agent /usr/local/bin/nex-agent
install -m 0755 /opt/nex/bin/nex-shim  /usr/local/bin/nex-shim
mkdir -p /var/lib/nex
# then run with the token shown in the panel:
#   nex-agent --api wss://panel.example.com/api/v1/agent/connect \
#     --node-id <NODE_UUID> --token <TOKEN> --data-dir /var/lib/nex
```

## 7. First login

Open the panel, register the first account — it becomes admin of its own
organization. Then create Minecraft servers under **Minecraft Servers → New**.

Installer-based flavors (Forge, NeoForge, Spigot, Quilt) run their installers
inside a throwaway `eclipse-temurin:21-jre` container during install — pulled
and run by NexRuntime itself, `runc` must be available on the node (it is,
per step 1).
