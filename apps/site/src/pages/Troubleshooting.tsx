import { PageHero } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';
import { Link } from 'react-router-dom';

export default function Troubleshooting() {
  return (
    <>
      <PageHero kicker="Docs" title="Troubleshooting" sub="Common issues and how to fix them." />
      <DocsLayout>
        <h2 id="logs">Service logs</h2>
        <pre><code>{`journalctl -u nex-api -f      # control plane
journalctl -u nex-agent -f   # node agent
journalctl -u caddy -f       # web server / TLS
journalctl -u nex-api --since "1 hour ago" | grep -i error`}</code></pre>

        <h2 id="agent">Node shows offline</h2>
        <ul>
          <li>Check <code>NEX_API_URL</code> in <code>/etc/nex/agent.env</code> is reachable from the node (<code>curl -v &lt;url&gt;</code>).</li>
          <li>Restart the agent after token changes: <code>systemctl restart nex-agent</code>.</li>
          <li>Firewall: nodes need outbound 443 (or your API port) only.</li>
          <li>Confirm <code>runc</code> is installed on the node: <code>runc --version</code>.</li>
        </ul>

        <h2>Server won't start</h2>
        <ul>
          <li>Open the server <strong>Console</strong> tab. Installer errors (Forge/NeoForge/Quilt) show there with the real cause.</li>
          <li>Verify the container state: <code>cat /var/lib/nex/runtime/containers/*/state.json</code>.</li>
          <li>RAM overcommit is blocked: lower another server's allocation or the create/update fails with a clear 409.</li>
          <li>Port conflicts only matter for proxies; Java servers are reached via their allocated port.</li>
        </ul>

        <h2>Proxy can't reach backend servers</h2>
        <p>Since v0.6.0 every server runs in its own network namespace. Backend links must use a host IP (the node's LAN/public IP or any published host address), <strong>not</strong> <code>127.0.0.1</code> — each container has its own loopback. Connections from the host itself to <code>127.0.0.1:&lt;port&gt;</code> still work via DNAT hairpin. Also make sure backend <code>server-ip</code>/<code>server.properties</code> binds <code>0.0.0.0</code>, not localhost.</p>

        <h2>Console accepts no commands</h2>
        <p>If logs stream but commands do nothing, the agent's attach channel is stale (usually after a server restart on an older agent version). Update the agent, or as a workaround restart <code>nex-agent</code>. Current agents rebuild the attach automatically.</p>

        <h2 id="panel">Panel unreachable</h2>
        <ul>
          <li><code>curl http://127.0.0.1:8080/api/v1/setup</code> on the host: is the API alive?</li>
          <li>Caddy status: <code>systemctl status caddy</code>; config at <code>/etc/caddy/Caddyfile</code>.</li>
          <li>Port 80/443 must be open inbound on the panel host.</li>
          <li>Check <code>NEX_PUBLIC_URL</code> in <code>/etc/nex/api.env</code> matches how you reach the panel.</li>
        </ul>

        <h2>Uploads fail or files are empty</h2>
        <p>Very old API versions had a 1 MB request limit that silently truncated uploads. Update <code>nex-api</code> (see <Link to="/updating">Updating</Link>); the current limit is ~190 MB per file. For bigger files, upload via the Files tab in chunks or copy directly on the node.</p>

        <h2>Plugin won't load after upload</h2>
        <p>Check the server log for "Failed to open plugin jar": the upload may have been corrupted by an old panel version. Re-upload the JAR after updating the panel, or install it via the plugin browser (Modrinth path was never affected).</p>

        <h2>Still stuck?</h2>
        <p>Open an issue on <a href="https://github.com/eliaslennig/NexMCPanel/issues" target="_blank" rel="noopener">GitHub</a> with the output of the relevant <code>journalctl</code> command and your install method.</p>
      </DocsLayout>
    </>
  );
}
