#!/usr/bin/env bash
# NexMCPanel one-shot installer for Debian/Ubuntu.
#
# Installs PostgreSQL, nex-api (with embedded job scheduler) and nex-agent,
# registers the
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
#   PUBLIC_URL    panel URL agents use        (default: http://<public-ip>)
#   NEX_VERSION   release tag to install     (default: latest -> resolved via API)
#   NEX_RELEASE_BASE  base URL for binary downloads
#                     (default: github releases; override for self-hosting)
#   SKIP_NODE=1   do not enroll this machine as a node
#   SKIP_CADDY=1  do not install/configure the panel web server
#   SKIP_IMAGES=1 do not pre-pull docker game images
#
# If nex-api/nex-scheduler/nex-agent/nex-cli binaries sit next to this script
# (bin/ or .), they are installed directly instead of being downloaded.
# If a prebuilt panel sits at panel/ next to this script, Caddy is installed
# to serve it and reverse-proxy /api to nex-api.

set -euo pipefail

log()  { printf '\033[1;34m[install]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[error]\033[0m  %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo bash install.sh)"

# ---------- args -------------------------------------------------------------
ADMIN_USER="${ADMIN_USER:-admin}"
ADMIN_PASS="${ADMIN_PASS:-}"
PUBLIC_URL="${PUBLIC_URL:-}"
NEX_VERSION="${NEX_VERSION:-latest}"
NEX_RELEASE_BASE="${NEX_RELEASE_BASE:-https://github.com/eliaslennig/NexMCPanel/releases/download}"
SKIP_NODE="${SKIP_NODE:-0}"
SKIP_CADDY="${SKIP_CADDY:-0}"
SKIP_IMAGES="${SKIP_IMAGES:-0}"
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
    --release-base) NEX_RELEASE_BASE="${2%/}"; shift 2;;
    *) die "unknown option: $1";;
  esac
done

# SCRIPT_DIR is empty when the script is piped via stdin (curl | bash);
# the release-bundle download below covers that case. nounset is relaxed
# here because BASH_SOURCE is an unset array element in that case.
set +u
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)" || SCRIPT_DIR=""
set -u
BIN_SRC=""
for cand in "$SCRIPT_DIR/bin" "$SCRIPT_DIR"; do
  [ -f "$cand/nex-api" ] && BIN_SRC="$cand" && break
done

# Prebuilt panel (vite dist output) shipped next to the script.
PANEL_SRC=""
for cand in "$SCRIPT_DIR/panel" "$SCRIPT_DIR"; do
  [ -f "$cand/index.html" ] && PANEL_SRC="$cand" && break
done

# Resolve "latest" to a concrete tag. Self-hosted bases expose a plain-text
# "latest" pointer file; the default GitHub base uses the releases API.
if [ "$NEX_VERSION" = "latest" ] && [ "$NEX_RELEASE_BASE" != "https://github.com/eliaslennig/NexMCPanel/releases/download" ]; then
  NEX_VERSION="$(curl -fsSL --max-time 10 "$NEX_RELEASE_BASE/latest" 2>/dev/null | tr -d '[:space:]' || true)"
  [[ "$NEX_VERSION" =~ ^v?[0-9] ]] || die "could not resolve latest release from $NEX_RELEASE_BASE/latest"
fi
if [ "$NEX_VERSION" = "latest" ] && [ "$NEX_RELEASE_BASE" = "https://github.com/eliaslennig/NexMCPanel/releases/download" ]; then
  NEX_VERSION="$(curl -fsSL --max-time 10 https://api.github.com/repos/eliaslennig/NexMCPanel/releases/latest \
    | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)"
  [ -z "$NEX_VERSION" ] && die "could not resolve latest release tag"
fi

# Self-contained mode: when binaries or the panel are not next to the
# script, download the release bundle once and use it for everything.
BUNDLE_TMP=""
if [ -z "$BIN_SRC" ] || [ -z "$PANEL_SRC" ]; then
  log "fetching release bundle $NEX_VERSION"
  BUNDLE_TMP="$(mktemp -d)"
  if curl -fsSL -o "$BUNDLE_TMP/nex.tar.gz" "$NEX_RELEASE_BASE/$NEX_VERSION/nex-$NEX_VERSION.tar.gz" \
     && tar -xzf "$BUNDLE_TMP/nex.tar.gz" -C "$BUNDLE_TMP"; then
    [ -z "$BIN_SRC" ] && [ -f "$BUNDLE_TMP/bin/nex-api" ] && BIN_SRC="$BUNDLE_TMP/bin"
    [ -z "$PANEL_SRC" ] && [ -f "$BUNDLE_TMP/panel/index.html" ] && PANEL_SRC="$BUNDLE_TMP/panel"
    log "bundle ready (bin=${BIN_SRC:-none}, panel=${PANEL_SRC:-none})"
  else
    log "bundle download failed, falling back to per-binary download"
    rm -rf "$BUNDLE_TMP"; BUNDLE_TMP=""
  fi
fi
trap '[ -n "$BUNDLE_TMP" ] && rm -rf "$BUNDLE_TMP"' EXIT

HOST_FQDN="$(hostname -f 2>/dev/null || hostname)"
# Public IP for IP-only access (no domain). ipify first, then primary NIC.
PUBLIC_IP="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)"
[ -z "$PUBLIC_IP" ] && PUBLIC_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
PUBLIC_URL_SET=0
[ -n "$PUBLIC_URL" ] && PUBLIC_URL_SET=1
[ -z "$PUBLIC_URL" ] && PUBLIC_URL="http://$HOST_FQDN:8080"
# When a prebuilt panel is installed, Caddy serves it and proxies /api —
# default to plain http://<public-ip> when no PUBLIC_URL was given.
if [ -n "$PANEL_SRC" ] && [ "$PUBLIC_URL_SET" = "0" ]; then
  PUBLIC_URL="http://${PUBLIC_IP:-$HOST_FQDN}"
fi
# Agents connect over websocket; derive ws(s) URL from the public URL.
WS_URL="$(echo "$PUBLIC_URL" | sed -e 's|^http://|ws://|' -e 's|^https://|wss://|')/api/v1/agent/connect"

# ---------- packages ---------------------------------------------------------
. /etc/os-release 2>/dev/null || true
case "${ID:-}" in debian|ubuntu) ;; *) die "this installer supports Debian/Ubuntu (detected: ${ID:-unknown})";; esac

log "installing packages"
export DEBIAN_FRONTEND=noninteractive
# Fresh VMs often run unattended-upgrades; apt's own lock timeout makes
# every apt call below wait instead of failing immediately.
APT="apt-get -o DPkg::Lock::Timeout=900"
# A previously interrupted run leaves dpkg half-configured; repair it.
dpkg --configure -a >/dev/null 2>&1 || true
$APT update -qq
$APT install -y -qq postgresql postgresql-contrib curl ca-certificates python3 runc >/dev/null
# Docker is required to actually run game server containers.
if ! command -v docker >/dev/null 2>&1; then
  log "installing docker.io"
  $APT install -y -qq docker.io >/dev/null || log "docker install failed, install it manually later"
fi
systemctl enable --now docker >/dev/null 2>&1 || true
systemctl enable --now postgresql >/dev/null 2>&1 || true

# Pre-pull the container images game servers run on, in the background, so
# the first server start doesn't wait on a multi-hundred-MB download.
if [ "$SKIP_IMAGES" != "1" ] && command -v docker >/dev/null 2>&1; then
  (
    sleep 10 # let dockerd finish initializing
    for img in eclipse-temurin:25-jre itzg/minecraft-bedrock-server:latest; do
      docker pull "$img" >>/var/log/nex-docker-pull.log 2>&1 || true
    done
  ) &
fi

id nex >/dev/null 2>&1 || useradd -r -s /usr/sbin/nologin -d /var/lib/nex -m nex
# The agent manages game containers through the Docker socket.
usermod -aG docker nex 2>/dev/null || true
mkdir -p /opt/nex/bin /opt/nex/releases /opt/nex/panel /var/lib/nex /etc/nex
# /opt/nex itself must be nex-writable: the panel updater stages
# panel-new-* dirs there. bin/panel are fully owned for binary swaps.
chown nex:nex /opt/nex
chown -R nex:nex /opt/nex/bin /opt/nex/panel

# Privileged updater helper: root-owned, invoked by nex-api via passwordless
# sudo so updates work regardless of directory ownership. Prefer the copy
# next to this script (release bundle), else fetch it from the release base.
HELPER_SRC=""
for cand in "$SCRIPT_DIR/nex-apply.sh" "$BUNDLE_TMP/nex-apply.sh"; do
  [ -n "$cand" ] && [ -f "$cand" ] && HELPER_SRC="$cand" && break
done
if [ -z "$HELPER_SRC" ] && [ "$NEX_RELEASE_BASE" != "https://github.com/eliaslennig/NexMCPanel/releases/download" ]; then
  HELPER_SRC="/tmp/nex-apply.sh"
  curl -fsSL -o "$HELPER_SRC" "$NEX_RELEASE_BASE/nex-apply.sh" || HELPER_SRC=""
fi
if [ -n "$HELPER_SRC" ]; then
  install -m 0755 -o root -g root "$HELPER_SRC" /usr/local/sbin/nex-apply
  rm -f /tmp/nex-apply.sh
  log "installed /usr/local/sbin/nex-apply"
else
  log "WARNING: nex-apply.sh not found, in-panel updates will use unprivileged fallback"
fi

# ---------- binaries ---------------------------------------------------------
install_bin() { # name
  local name="$1" src dst
  if [ -n "$BIN_SRC" ] && [ -f "$BIN_SRC/$name" ]; then src="$BIN_SRC/$name"; else
    log "downloading $name ($NEX_VERSION)"
    src="/tmp/$name"
    curl -fsSL -o "$src" "$NEX_RELEASE_BASE/$NEX_VERSION/$name"
    chmod +x "$src"
  fi
  dst="/opt/nex/bin/$name"
  install -m 0755 "$src" "$dst"
  chown nex:nex "$dst"
  rm -f "/tmp/$name"
}
install_bin nex-api
install_bin nex-cli
if [ "$SKIP_NODE" != "1" ]; then
  install_bin nex-agent
  install_bin nex-shim
fi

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

# Upsert managed keys so re-running the installer on an existing host
# updates NexMCPanel without wiping custom env vars.
mkdir -p /etc/nex
touch /etc/nex/api.env
upsert_env() { # file key value
  if grep -q "^$2=" "$1" 2>/dev/null; then
    sed -i "s|^$2=.*|$2=$3|" "$1"
  else
    printf '%s=%s\n' "$2" "$3" >> "$1"
  fi
}
upsert_env /etc/nex/api.env NEX_DATABASE_URL "postgres://$DB_USER:$DB_PASS@localhost:5432/$DB_NAME?sslmode=disable"
upsert_env /etc/nex/api.env NEX_ADDR "$ADDR"
upsert_env /etc/nex/api.env NEX_PUBLIC_URL "$PUBLIC_URL"
upsert_env /etc/nex/api.env NEX_SECURE_COOKIES "$([ "${PUBLIC_URL#https}" != "$PUBLIC_URL" ] && echo 1 || echo 0)"
upsert_env /etc/nex/api.env NEX_REGISTRATION_OPEN 1
upsert_env /etc/nex/api.env NEX_AGENT_DATA_DIR /var/lib/nex
# Auto-updater: check the release mirror every 2 minutes.
upsert_env /etc/nex/api.env NEX_AUTO_UPDATE 1
upsert_env /etc/nex/api.env NEX_AUTO_UPDATE_INTERVAL 1m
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
ExecStart=/opt/nex/bin/nex-api
Restart=always
RestartSec=5
# NoNewPrivileges must stay off: the updater calls the root-owned
# /usr/local/sbin/nex-apply helper via passwordless sudo.
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/var/lib/nex /opt/nex

[Install]
WantedBy=multi-user.target
EOF

# The job dispatcher runs embedded in nex-api: it must share the process's
# agent WebSocket hub, so a standalone nex-scheduler can never see agents.
# Remove a stale unit from older installs.
systemctl disable --now nex-scheduler >/dev/null 2>&1 || true
rm -f /etc/systemd/system/nex-scheduler.service /usr/local/bin/nex-scheduler

systemctl daemon-reload
systemctl enable --now nex-api

# Passwordless sudo for the in-panel updater: nex-api may restart the nex
# units and invoke the root-owned nex-apply helper for file swaps.
# Tightly scoped to those two commands.
if command -v sudo >/dev/null 2>&1; then
  cat > /etc/sudoers.d/nex-updates <<'EOF'
nex ALL=(root) NOPASSWD: /bin/systemctl restart nex-api.service, /bin/systemctl restart nex-agent.service
nex ALL=(root) NOPASSWD: /usr/local/sbin/nex-apply
EOF
  chmod 440 /etc/sudoers.d/nex-updates
fi

# ---------- panel web server (caddy) ----------------------------------------
if [ -n "$PANEL_SRC" ] && [ "$SKIP_CADDY" != "1" ]; then
  log "installing panel web server (caddy)"
  if ! command -v caddy >/dev/null 2>&1; then
    $APT install -y -qq caddy >/dev/null 2>&1 || log "caddy install failed, serve $PANEL_SRC manually"
  fi
  if command -v caddy >/dev/null 2>&1; then
    mkdir -p /opt/nex/panel
    cp -a "$PANEL_SRC/." /opt/nex/panel/
    chown -R nex:nex /opt/nex/panel

    # Site address = scheme://host[:port] from PUBLIC_URL. Keeping the
    # scheme matters: http://1.2.3.4 stays plain HTTP on :80 instead of
    # Caddy trying (and failing) to get a TLS cert for an IP literal.
    SITE_ADDR="$(echo "$PUBLIC_URL" | sed -e 's|/.*||')"
    API_PORT="${ADDR##*:}"
    cat > /etc/caddy/Caddyfile <<EOF
$SITE_ADDR {
	root * /opt/nex/panel
	encode zstd gzip
	handle /api/* {
		reverse_proxy 127.0.0.1:$API_PORT
	}
	handle /healthz {
		reverse_proxy 127.0.0.1:$API_PORT
	}
	# Self-hosted release artifacts: /releases/<version>/<file>
	handle /releases/* {
		root * /opt/nex
		file_server
	}
	handle {
		try_files {path} /index.html
		file_server
	}
}
EOF
    systemctl enable --now caddy >/dev/null 2>&1 || systemctl reload caddy 2>/dev/null || true
    log "panel served at $PUBLIC_URL via caddy"

    # Open the web port if ufw is active.
    if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
      WEB_PORT="$(echo "$SITE_ADDR" | sed -n 's/.*:\([0-9]*\)$/\1/p')"
      WEB_PORT="${WEB_PORT:-80}"
      ufw allow "$WEB_PORT"/tcp >/dev/null 2>&1 || true
      ufw allow 443/tcp >/dev/null 2>&1 || true
    fi
  fi
elif [ -z "$PANEL_SRC" ]; then
  log "no prebuilt panel found — serve apps/panel/dist yourself (see docs/debian.md)"
fi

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
NEX_RUNTIME=${NEX_RUNTIME:-nex}
NEX_RUNTIME_DIR=/var/lib/nex/runtime
EOF
    chmod 600 /etc/nex/agent.env

    # The docker runtime runs unprivileged (docker group); the own nex
    # runtime needs root for namespaces, mounts and cgroups.
    if [ "${NEX_RUNTIME:-nex}" = "nex" ]; then
      AGENT_USER=root
      AGENT_GROUP=root
      AGENT_SUPP=""
    else
      AGENT_USER=nex
      AGENT_GROUP=nex
      AGENT_SUPP="SupplementaryGroups=docker"
    fi

    cat > /etc/systemd/system/nex-agent.service <<EOF
[Unit]
Description=NexMCPanel node agent
After=network-online.target docker.service nex-api.service
Wants=network-online.target

[Service]
Type=simple
User=$AGENT_USER
Group=$AGENT_GROUP
$AGENT_SUPP
EnvironmentFile=/etc/nex/agent.env
ExecStart=/opt/nex/bin/nex-agent
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/var/lib/nex /run/nex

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
[ -n "$PANEL_SRC" ] && [ "$SKIP_CADDY" != "1" ] && cat <<EOF
 Panel is served by caddy from /opt/nex/panel (auto HTTPS with a domain).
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
