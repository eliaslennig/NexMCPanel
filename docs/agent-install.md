# Installing nex-agent on a Linux node

## Requirements

- Linux (x86_64 or arm64)
- Docker Engine installed and running (`docker ps` works)
- A dedicated unprivileged user in the `docker` group
- Outbound HTTPS/WSS access to the NEX panel

## 1. Build the binary

```bash
git clone <repo> nex && cd nex
go build -o nex-agent ./cmd/nex-agent
sudo install -m 0755 nex-agent /usr/local/bin/
```

Or use the provided image: `deploy/Dockerfile.agent`.

## 2. Enroll the node

In the panel: **Nodes → Add node**. Copy the `agent_token` (shown once) and the
node ID.

## 3. Run as a systemd service

`/etc/systemd/system/nex-agent.service`:

```ini
[Unit]
Description=NEX Node Agent
After=network-online.target docker.service
Wants=network-online.target

[Service]
User=nex
Group=docker
ExecStart=/usr/local/bin/nex-agent \
  --api wss://panel.example.com/api/v1/agent/connect \
  --node-id 00000000-0000-0000-0000-000000000000 \
  --token CHANGE_ME \
  --data-dir /var/lib/nex
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/nex
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd --system --gid docker --home-dir /var/lib/nex --shell /usr/sbin/nologin nex
sudo mkdir -p /var/lib/nex && sudo chown nex:docker /var/lib/nex
sudo systemctl daemon-reload && sudo systemctl enable --now nex-agent
journalctl -u nex-agent -f
```

The agent connects outbound only; no firewall inbound rules are needed for it.

## 4. Token rotation / revocation

- **Rotate**: Nodes → ⋯ → Rotate token. The agent disconnects; update the
  service file with the new token and `systemctl restart nex-agent`.
- **Revoke**: delete the node in the panel; the agent's connection is closed
  and its token stops working.

## Data layout on the node

```
/var/lib/nex/
  servers/<server-uuid>/   bind-mounted into the game container at /data
  backups/<backup-uuid>.tar.gz
```

## Security model

- The agent token is a bearer credential — store it like a password (systemd
  `EnvironmentFile=` with `0600` perms works).
- The agent only executes typed jobs dispatched by the control plane; there is
  no remote shell.
- File operations are confined to each server's directory (`internal/files`
  rejects traversal and symlink escapes).
- Containers run unprivileged with dropped capabilities.
