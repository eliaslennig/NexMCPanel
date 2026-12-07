# Installing nex-agent on a Linux node

## Requirements

- Linux (x86_64 or arm64), Debian/Ubuntu recommended
- `runc` installed (`apt-get install runc`) — the only runtime dependency
- **Root**: the agent must run as root — NexRuntime needs namespaces,
  mounts and cgroups. No Docker, no containerd, no docker group.
- Outbound HTTPS/WSS access to the NEX panel

## 1. Build the binary

```bash
git clone <repo> nex && cd nex
go build -o nex-agent ./cmd/nex-agent
go build -o nex-shim  ./cmd/nex-shim
sudo install -m 0755 nex-agent nex-shim /usr/local/bin/
```

`nex-shim` must sit next to `nex-agent` (or on `PATH`) — it supervises each
game container.

## 2. Enroll the node

In the panel: **Nodes → Add node**. Copy the `agent_token` (shown once) and the
node ID.

## 3. Run as a systemd service

`/etc/systemd/system/nex-agent.service`:

```ini
[Unit]
Description=NEX Node Agent
After=network-online.target
Wants=network-online.target

[Service]
User=root
ExecStart=/usr/local/bin/nex-agent \
  --api wss://panel.example.com/api/v1/agent/connect \
  --node-id 00000000-0000-0000-0000-000000000000 \
  --token CHANGE_ME \
  --data-dir /var/lib/nex
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo mkdir -p /var/lib/nex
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
  servers/<server-uuid>/        bind-mounted into the game container at /data
  backups/<backup-uuid>.tar.gz
  runtime/                      NexRuntime state root
    images/                     own OCI image store (manifest + blobs + rootfs)
    containers/<name>/          per-container bundle, state.json, logs, console FIFO
```

## Security model

- The agent token is a bearer credential — store it like a password (systemd
  `EnvironmentFile=` with `0600` perms works).
- The agent only executes typed jobs dispatched by the control plane; there is
  no remote shell.
- File operations are confined to each server's directory (`internal/files`
  rejects traversal and symlink escapes).
- Containers run unprivileged: capabilities dropped, `no-new-privileges`,
  cgroup v2 CPU/memory limits, read-only `/proc`+`/sys` paths.
