#!/usr/bin/env bash
# NexMCPanel one-shot installer for Debian/Ubuntu.
#
# Installs PostgreSQL, nex-api, nex-scheduler and nex-agent, registers the
# first admin account and automatically enrolls this machine as a node.
#
# Usage:
#   curl -fsSL https://<your-host>/install.sh | sudo bash
#   # or from a release directory containing the binaries:
#   sudo ./install.sh [--admin-user NAME] [--admin-pass PASS] [--public-url URL]
#
# Options / env:
#   ADMIN_USER    first admin username        (default: admin)
#   ADMIN_PASS    first admin password        (default: random, printed once)
#   PUBLIC_URL    panel URL agents use        (default: http://<host>:8080)
#   NEX_VERSION   release version to download (default: latest)
#   SKIP_NODE=1   do not enroll this machine as a node
#
# If nex-api/nex-scheduler/nex-agent binaries sit next to this script (bin/ or .),
# they are installed directly instead of being downloaded.

set -euo pipefail

log()  { printf '\033[1;34m[install]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[error]\033[0m  %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo bash install.sh)"

# ---------- args -------------------------------------------------------------
ADMIN_USER="${ADMIN_USER:-admin}"
ADMIN_PASS="${ADMIN_PASS:-}"
PUBLIC_URL="${PUBLIC_URL:-}"
NEX_VERSION="${NEX_VERSION:-latest}"
SKIP_NODE="${SKIP_NODE:-0}"
ADDR=":8080"
DB_NAME=nex
DB_USER=nex
DB_PASS="$(head -c 24 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 24)"

while [ $# -gt 0 ]; do
  case "$1" in
    --admin-user) ADMIN_USER="$2"; shift 2;;
    --admin-pass) ADMIN_PASS="$2"; shift 2;;
    --public-url) PUBLIC_URL="$2"; shift 2;;
    --version)    NEX_VERSION="$2"; shift 2;;
    --addr)       ADDR="$2"; shift 2;;
    *) die "unknown option: $1";;
  esac
done

HOST_FQDN="$(hostname -f 2>/dev/null || hostname)"
[ -z "$PUBLIC_URL" ] && PUBLIC_URL="http://$HOST_FQDN:8080"
# Agents connect over websocket; derive ws(s) URL from the public URL.
WS_URL="$(echo "$PUBLIC_URL" | sed -e 's|^http://|ws://|' -e 's|^https://|wss://|')/api/v1/agent/connect"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_SRC=""
for cand in "$SCRIPT_DIR/bin" "$SCRIPT_DIR"; do
  [ -f "$cand/nex-api" ] && BIN_SRC="$cand" && break
done

# ---------- packages ---------------------------------------------------------
. /etc/os-release 2>/dev/null || true
case "${ID:-}" in debian|ubuntu) ;; *) die "this installer supports Debian/Ubuntu (detected: ${ID:-unknown})";; esac

log "installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq postgresql postgresql-contrib curl ca-certificates python3 >/dev/null
# Docker is required to actually run game server containers.
if ! command -v docker >/dev/null 2>&1; then
  log "installing docker.io"
  apt-get install -y -qq docker.io >/dev/null || log "docker install failed, install it manually later"
fi
systemctl enable --now docker >/dev/null 2>&1 || true
systemctl enable --now postgresql >/dev/null 2>&1 || true

id nex >/dev/null 2>&1 || useradd -r -s /usr/sbin/nologin -d /var/lib/nex -m nex
# The agent manages game containers through the Docker socket.
usermod -aG docker nex 2>/dev/null || true
mkdir -p /opt/nex /var/lib/nex /etc/nex

# ---------- binaries ---------------------------------------------------------
install_bin() { # name
  local name="$1" src dst
  if [ -n "$BIN_SRC" ] && [ -f "$BIN_SRC/$name" ]; then src="$BIN_SRC/$name"; else
    log "downloading $name ($NEX_VERSION)"
    src="/tmp/$name"
    curl -fsSL -o "$src" "https://github.com/nex-sh/nex/releases/download/v${NEX_VERSION#v}/$name"
    chmod +x "$src"
  fi
  dst="/usr/local/bin/$name"
  install -m 0755 "$src" "$dst"
  rm -f "/tmp/$name"
}
install_bin nex-api
install_bin nex-scheduler
[ "$SKIP_NODE" = "1" ] || install_bin nex-agent

# ---------- database ---------------------------------------------------------
log "configuring postgresql"
sleep 2 # let the service come up
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL >/dev/null
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='$DB_USER') THEN
    CREATE ROLE $DB_USER LOGIN PASSWORD '$DB_PASS';
  ELSE
    ALTER ROLE $DB_USER WITH PASSWORD '$DB_PASS';
  END IF;
END \$\$;
SELECT 'CREATE DATABASE $DB_NAME OWNER $DB_USER'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='$DB_NAME')\gexec
SQL

cat > /etc/nex/api.env <<EOF
NEX_DATABASE_URL=postgres://$DB_USER:$DB_PASS@localhost:5432/$DB_NAME?sslmode=disable
NEX_ADDR=$ADDR
NEX_PUBLIC_URL=$PUBLIC_URL
NEX_SECURE_COOKIES=$([ "${PUBLIC_URL#https}" != "$PUBLIC_URL" ] && echo 1 || echo 0)
NEX_REGISTRATION_OPEN=1
NEX_AGENT_DATA_DIR=/var/lib/nex
EOF
chmod 600 /etc/nex/api.env
chown nex:nex /etc/nex/api.env /var/lib/nex

# ---------- systemd ----------------------------------------------------------
log "writing systemd units"
cat > /etc/systemd/system/nex-api.service <<'EOF'
[Unit]
Description=NexMCPanel API
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=nex
Group=nex
EnvironmentFile=/etc/nex/api.env
ExecStart=/usr/local/bin/nex-api
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/var/lib/nex

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/nex-scheduler.service <<'EOF'
[Unit]
Description=NexMCPanel job scheduler
After=network-online.target nex-api.service postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=nex
Group=nex
EnvironmentFile=/etc/nex/api.env
ExecStart=/usr/local/bin/nex-scheduler
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now nex-api nex-scheduler

# ---------- first admin + node ----------------------------------------------
API="http://127.0.0.1${ADDR}"
log "waiting for api"
for i in $(seq 1 30); do
  curl -fsS "$API/api/v1/setup" >/dev/null 2>&1 && break
  sleep 1
done

JAR=/tmp/nex-cookies.txt; rm -f "$JAR"
if [ "$(curl -fsS "$API/api/v1/setup" | grep -o '"needs_setup":[a-z]*' | cut -d: -f2)" = "true" ]; then
  [ -z "$ADMIN_PASS" ] && ADMIN_PASS="$(head -c 18 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 18)Nx!"
  log "creating admin account '$ADMIN_USER'"
  curl -fsS -c "$JAR" -X POST "$API/api/v1/auth/register" \
    -H 'Content-Type: application/json' \
    -d "{\"username\":\"$ADMIN_USER\",\"display_name\":\"$ADMIN_USER\",\"password\":\"$ADMIN_PASS\"}" >/dev/null
  curl -fsS -c "$JAR" -b "$JAR" -X POST "$API/api/v1/auth/login" \
    -H 'Content-Type: application/json' \
    -d "{\"login\":\"$ADMIN_USER\",\"password\":\"$ADMIN_PASS\"}" >/dev/null
else
  log "users already exist, skipping admin bootstrap (log in via the panel)"
  ADMIN_PASS=""
fi

if [ "$SKIP_NODE" != "1" ] && [ -s "$JAR" ]; then
  log "enrolling this machine as a node"
  NODE_JSON="$(curl -fsS -b "$JAR" -X POST "$API/api/v1/nodes" \
    -H 'Content-Type: application/json' \
    -d "{\"name\":\"$HOST_FQDN\",\"fqdn\":\"127.0.0.1\",\"daemon_port\":8081}")"
  NODE_ID="$(echo "$NODE_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["id"])' 2>/dev/null || true)"
  AGENT_TOKEN="$(echo "$NODE_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["agent_token"])' 2>/dev/null || true)"
  CONNECT_URL="$(echo "$NODE_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"].get("connect_url") or "")' 2>/dev/null || true)"
  [ -z "$CONNECT_URL" ] && CONNECT_URL="$WS_URL"

  if [ -n "$NODE_ID" ] && [ -n "$AGENT_TOKEN" ]; then
    cat > /etc/nex/agent.env <<EOF
NEX_API_URL=$CONNECT_URL
NEX_NODE_ID=$NODE_ID
NEX_NODE_TOKEN=$AGENT_TOKEN
NEX_DATA_DIR=/var/lib/nex
NEX_GAMES=minecraft_java,minecraft_bedrock,paper,purpur,folia,fabric,forge,neoforge,spigot,quilt,velocity,waterfall,travertine,bungeecord
EOF
    chmod 600 /etc/nex/agent.env

    cat > /etc/systemd/system/nex-agent.service <<'EOF'
[Unit]
Description=NexMCPanel node agent
After=network-online.target docker.service nex-api.service
Wants=network-online.target

[Service]
Type=simple
User=nex
Group=nex
SupplementaryGroups=docker
EnvironmentFile=/etc/nex/agent.env
ExecStart=/usr/local/bin/nex-agent
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/var/lib/nex

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable --now nex-agent
    log "node agent started (node id: $NODE_ID)"
  else
    log "node enrollment failed, create the node manually in the panel"
  fi
fi

# ---------- done -------------------------------------------------------------
cat <<EOF

============================================================
 NexMCPanel installed.

 Panel:     $PUBLIC_URL
 API:       http://127.0.0.1$ADDR
 Database:  postgres://$DB_USER@localhost:5432/$DB_NAME
EOF
if [ -n "$ADMIN_PASS" ]; then
  cat <<EOF
 Admin:     $ADMIN_USER
 Password:  $ADMIN_PASS   (shown once, store it safely)
EOF
fi
[ "$SKIP_NODE" = "1" ] || cat <<EOF
 Node:      this machine is enrolled; check Nodes in the panel.

 Next: open the panel, create a server. Docker must be running
 for containerized server types.
============================================================
EOF
