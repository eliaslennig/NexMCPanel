import { PageHero } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';
import { RELEASES_URL } from '../config';

export default function Updating() {
  return (
    <>
      <PageHero kicker="Docs" title="Updating" sub="Keep the panel current without losing data." />
      <DocsLayout>
        <h2>In-panel updates (recommended)</h2>
        <p>NexMCPanel ships its own release system. Releases are published into{' '}
          <code>/opt/nex/releases</code> on the panel host with{' '}
          <code>deploy/publish.sh</code>, and the panel picks them up automatically:</p>
        <ol>
          <li>Open <strong>Settings → Updates</strong> (admin only).</li>
          <li>Click <strong>Update</strong> next to each component: API, node agent and panel UI.</li>
          <li>The API and agent restart themselves; the panel applies instantly.</li>
          <li>Every update keeps a <code>.bak</code> backup — use <strong>Rollback</strong> if something breaks.</li>
        </ol>
        <p>Node agents on other machines update from the <strong>Nodes</strong> page via the{' '}
          <strong>Update agent</strong> button; the agent downloads, verifies (SHA-256) and swaps
          its own binary, then restarts via systemd.</p>

        <h2>Publishing a release</h2>
        <p>Build the bundle, copy it to the panel host and publish:</p>
        <pre><code>{`bash deploy/release.sh vX.Y.Z
scp release/nex-vX.Y.Z.tar.gz root@&lt;panel&gt;:/tmp/
# on the panel host:
cd /tmp && tar xzf nex-vX.Y.Z.tar.gz && ./publish.sh vX.Y.Z .`}</code></pre>
        <p><code>publish.sh</code> stages binaries + panel archive into{' '}
          <code>/opt/nex/releases/&lt;version&gt;/</code>, writes the SHA-256 manifest and
          flips the <code>latest</code> pointer atomically.</p>

        <h2>Manual update (without the panel)</h2>
        <p>Re-run the installer against the self-hosted release base. It upgrades binaries
          in place and keeps your database, config and running servers:</p>
        <pre><code>{`curl -fsSL ${RELEASES_URL}/install.sh | sudo bash -s -- \\
  --release-base ${RELEASES_URL}`}</code></pre>
        <p>Pin a version with <code>NEX_VERSION=vX.Y.Z</code> or <code>--version</code>.</p>

        <h2>Database migrations</h2>
        <p>Migrations are embedded in <code>nex-api</code> and run automatically at startup.
          Always back up important servers before major version jumps.</p>

        <h2>Downtime expectations</h2>
        <ul>
          <li><code>nex-api</code> restart: panel unreachable for a few seconds; running game servers keep running (agents reconnect).</li>
          <li><code>nex-agent</code> restart: in-flight jobs retry automatically.</li>
          <li>Game servers themselves are not restarted by panel updates.</li>
        </ul>

        <div className="note blue"><strong>Releases:</strong> binaries and install bundles are
          self-hosted at <code>{RELEASES_URL}</code> — no GitHub account needed.</div>
      </DocsLayout>
    </>
  );
}
