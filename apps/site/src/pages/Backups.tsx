import { PageHero } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';
import { Link } from 'react-router-dom';

export default function Backups() {
  return (
    <>
      <PageHero kicker="Docs" title="Backups" sub="Point-in-time snapshots of your servers, created and restored from the panel." />
      <DocsLayout>
        <h2>How backups work</h2>
        <p>Each server has a <strong>Backups</strong> tab. Creating a backup produces a <code>.tar.gz</code> archive of the server directory with a SHA-256 checksum, stored on the node under <code>/var/lib/nex/backups/</code>. The job runs through the same reliable queue as installs and file operations, so progress is visible and survives disconnects.</p>

        <h2>Creating backups</h2>
        <ul>
          <li><strong>Manual:</strong> Backups tab &rarr; Create backup. Optionally enable <strong>world-only mode</strong> to snapshot just the world folders.</li>
          <li><strong>Scheduled:</strong> Server &rarr; Settings &rarr; Backups. Set an interval (minutes, hours or daily) and how many backups to keep.</li>
        </ul>
        <p>Retention auto-prunes the oldest snapshots beyond the configured count.</p>

        <h2>Restoring</h2>
        <ol>
          <li>Stop the server first (restores overwrite live files).</li>
          <li>Backups tab &rarr; pick a snapshot &rarr; Restore.</li>
          <li>The archive is verified against its checksum before extraction.</li>
        </ol>
        <div className="note"><strong>Important:</strong> always stop the server before restoring. A running Minecraft server holds world data in memory and will overwrite restored files on its next save.</div>

        <h2>Downloading snapshots</h2>
        <p>Download any backup through the panel for off-box storage. For real disaster recovery, copy snapshots to external storage (S3, B2, another machine) on a schedule; node-local backups don't survive losing the VPS.</p>

        <h2>World imports via files</h2>
        <p>Need to move a world between servers? Stop the target, upload the world folder through the Files tab (drag &amp; drop works), then start. See <Link to="/features">file manager features</Link>.</p>
      </DocsLayout>
    </>
  );
}
