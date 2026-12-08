import { PageHero } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';
import { Link } from 'react-router-dom';

export default function Nodes() {
  return (
    <>
      <PageHero kicker="Docs" title="Adding nodes" sub="Any Debian/Ubuntu machine can host your Minecraft servers. NexRuntime is built in." />
      <DocsLayout>
        <p>A <strong>node</strong> is any machine that runs Minecraft servers: a VPS, dedicated server, home lab box or even a Raspberry Pi with enough RAM. The panel itself can be a node (the installer enrolls it automatically), and you can add as many more as you want.</p>

        <h2>How agents connect</h2>
        <p>Each node runs <code>nex-agent</code>, a small Go daemon. Instead of the panel connecting <em>to</em> the node, the agent dials <em>out</em> to the panel over an outbound WebSocket (<code>/api/v1/agent/connect</code>) authenticated with a per-node token.</p>
        <ul>
          <li>No inbound ports needed on nodes: NAT, home routers and firewalls are fine.</li>
          <li>Jobs (install, start/stop, backups, file ops) travel over this socket and are persisted in PostgreSQL first, so nothing is lost if a node drops offline.</li>
          <li>Console output and live stats stream back the same way.</li>
        </ul>

        <h2>Enrolling a node</h2>
        <ol>
          <li>In the panel open <strong>Nodes &rarr; New node</strong> and give it a name.</li>
          <li>The enroll dialog shows a one-time agent token plus a <strong>Download install script (Debian)</strong> button.</li>
          <li>Copy the script to the target machine and run it as root: <code>sudo bash nex-agent-install.sh</code>.</li>
          <li>The script installs <code>runc</code> (the only runtime dependency; NexMCPanel ships its own container runtime), the systemd unit and starts the agent as root. The node appears online within seconds.</li>
        </ol>
        <p>Requirements on the node: Debian/Ubuntu with <code>runc</code> (the script installs it), outbound HTTPS (or your API port) reachable. No Docker, no containerd.</p>

        <h2>Manual agent setup</h2>
        <p>For non-Debian systems or custom setups (the agent must run as root):</p>
        <pre><code>{`install -m 0755 nex-agent /usr/local/bin/nex-agent
mkdir -p /var/lib/nex && chown nex:nex /var/lib/nex

nex-agent --api wss://panel.example.com/api/v1/agent/connect \\
  --node-id <NODE_UUID> --token <TOKEN> --data-dir /var/lib/nex`}</code></pre>
        <p>Environment variables work too: <code>NEX_API_URL</code>, <code>NEX_NODE_ID</code>, <code>NEX_NODE_TOKEN</code>, <code>NEX_DATA_DIR</code>, <code>NEX_GAMES</code>.</p>

        <h2>Resource safety</h2>
        <ul>
          <li>The panel tracks each node's total RAM and CPU from heartbeats and <strong>blocks allocations that would overcommit</strong> the machine.</li>
          <li>CPU is set automatically at creation (~1 core per 4 GB RAM) and clamped to the node's core count.</li>
          <li>Every server runs in its own unprivileged container on NexRuntime (dropped capabilities, resource limits), so a crashed server can't affect siblings.</li>
        </ul>

        <h2>Troubleshooting nodes</h2>
        <ul>
          <li><strong>Node offline:</strong> check <code>journalctl -u nex-agent -f</code> on the node and that <code>NEX_API_URL</code> in <code>/etc/nex/agent.env</code> is reachable.</li>
          <li><strong>Token rotated:</strong> re-run enrollment or update the token, then <code>systemctl restart nex-agent</code>.</li>
          <li><strong>See also:</strong> <Link to="/troubleshooting">agent troubleshooting</Link>.</li>
        </ul>
      </DocsLayout>
    </>
  );
}
