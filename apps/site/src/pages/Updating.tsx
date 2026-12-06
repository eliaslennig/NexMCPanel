import { PageHero } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';
import { RELEASES_URL } from '../config';

export default function Updating() {
  return (
    <>
      <PageHero kicker="Docs" title="Updating" sub="NexMCPanel updates itself. Releases live on this website." />
      <DocsLayout>
        <h2>Auto-update (default)</h2>
        <p><code>nex-api</code> runs a background updater that checks{' '}
          <code>{RELEASES_URL}/latest</code> shortly after boot and then every{' '}
          <code>NEX_AUTO_UPDATE_INTERVAL</code> (default <code>30m</code>). When a newer
          release exists it downloads the artifacts, verifies SHA-256, keeps a{' '}
          <code>.bak</code> backup and applies them in order: node agent, panel UI,
          then the API last (the panel reloads once during the API restart).</p>
        <p>Configuration in <code>/etc/nex/api.env</code>:</p>
        <pre><code>{`NEX_AUTO_UPDATE=0                  # disable auto-updates
NEX_AUTO_UPDATE_INTERVAL=15m       # check interval
NEX_RELEASES_URL=${RELEASES_URL}   # release mirror ('local' = /opt/nex/releases only)`}</code></pre>

        <h2>Manual updates</h2>
        <p>The <strong>Updates</strong> page (admin only, sidebar → System) shows the
          installed vs. latest version per component. <strong>Update all</strong>{' '}
          applies everything in one click; single components can be updated or rolled
          back individually. Node agents on other machines update from the{' '}
          <strong>Nodes</strong> page via <strong>Update agent</strong>; the agent
          downloads the binary from this website, verifies SHA-256 and swaps itself.</p>

        <h2>How updates are applied</h2>
        <p>File swaps and service restarts run through a root-owned helper,
          <code>/usr/local/sbin/nex-apply</code>, invoked via passwordless sudo, so
          updates work regardless of directory ownership. The systemd unit allows
          exactly two sudo commands: the helper and <code>systemctl restart</code>{' '}
          for <code>nex-api</code>/<code>nex-agent</code>. Every update keeps a{' '}
          <code>.bak</code> backup — use <strong>Rollback</strong> on the Updates page
          if something breaks.</p>

        <h2>Publishing a release</h2>
        <p>Build the bundle and publish it to the website's release mirror — no VPS
          access needed for the artifacts themselves:</p>
        <pre><code>{`bash deploy/release.sh vX.Y.Z
bash deploy/site-release.sh vX.Y.Z release/
git add apps/site/public/releases && git commit && git push`}</code></pre>
        <p>Vercel deploys <code>apps/site/public/releases</code> automatically; the
          auto-updater picks the release up on its next check. Optionally mirror the
          release into the panel host's local repo for offline fallback:</p>
        <pre><code>{`cd /tmp && curl -fsSL -o nex-vX.Y.Z.tar.gz \\
  ${RELEASES_URL}/vX.Y.Z/nex-vX.Y.Z.tar.gz \\
  && tar xzf nex-vX.Y.Z.tar.gz && ./publish.sh vX.Y.Z .`}</code></pre>

        <h2>Manual install / reinstall</h2>
        <p>Re-run the installer against the self-hosted release base. It upgrades
          binaries in place, installs the update helper and sudoers rules, and keeps
          your database, config and running servers:</p>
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

        <div className="note blue"><strong>Releases:</strong> binaries, manifests and the
          install bundle are self-hosted at <code>{RELEASES_URL}</code> — no GitHub
          account needed.</div>
      </DocsLayout>
    </>
  );
}
