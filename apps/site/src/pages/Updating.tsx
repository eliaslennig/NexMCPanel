import { PageHero } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';

export default function Updating() {
  return (
    <>
      <PageHero kicker="Docs" title="Updating" sub="Keep the panel current without losing data." />
      <DocsLayout>
        <h2>Full update</h2>
        <p>Re-run the installer. It upgrades the binaries in place and keeps your database, configuration and all running servers:</p>
        <pre><code>curl -fsSL https://raw.githubusercontent.com/eliaslennig/NexMCPanel/main/deploy/install.sh | sudo bash</code></pre>
        <p>Pin a specific release with <code>NEX_VERSION=vX.Y.Z</code> or <code>--version</code>.</p>

        <h2>Single component</h2>
        <p>Update just the API (same pattern works for <code>nex-agent</code>, <code>nex-cli</code>):</p>
        <pre><code>{`systemctl stop nex-api
curl -fsSL -o /usr/local/bin/nex-api \\
  https://github.com/eliaslennig/NexMCPanel/releases/latest/download/nex-api
chmod +x /usr/local/bin/nex-api
systemctl start nex-api`}</code></pre>

        <h2>Panel frontend</h2>
        <p>The panel is a static build served by Caddy from <code>/opt/nex/panel</code>. To update it, extract the <code>panel/</code> directory from the release tarball and swap it in:</p>
        <pre><code>{`cd /tmp && curl -fsSL -o nex.tar.gz \\
  https://github.com/eliaslennig/NexMCPanel/releases/latest/download/nex-v0.1.0.tar.gz \\
  && tar xzf nex.tar.gz panel \\
  && rm -rf /opt/nex/panel.old && mv /opt/nex/panel /opt/nex/panel.old \\
  && mv panel /opt/nex/panel`}</code></pre>
        <p>Hard-refresh the browser afterwards (Ctrl+F5).</p>

        <h2>Database migrations</h2>
        <p>Migrations are embedded in <code>nex-api</code> and run automatically at startup. Always back up important servers before major version jumps.</p>

        <h2>Downtime expectations</h2>
        <ul>
          <li><code>nex-api</code> restart: panel unreachable for a few seconds; running game servers keep running (agents reconnect).</li>
          <li><code>nex-agent</code> restart: in-flight jobs retry automatically.</li>
          <li>Game servers themselves are not restarted by panel updates.</li>
        </ul>

        <div className="note"><strong>Tip:</strong> check <a href="https://github.com/eliaslennig/NexMCPanel/releases" target="_blank" rel="noopener">GitHub Releases</a> for changelogs before updating.</div>
      </DocsLayout>
    </>
  );
}
