import { PageHero } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';

export default function Users() {
  return (
    <>
      <PageHero kicker="Docs" title="Users & permissions" sub="Share your servers without sharing the whole panel." />
      <DocsLayout>
        <h2>Account types</h2>
        <ul>
          <li><strong>Admin:</strong> full platform access. Manages users, nodes, templates and every server. The first registered account becomes admin automatically.</li>
          <li><strong>Regular user:</strong> sees only the servers explicitly shared with them. Can use console, files, plugins and backups on those servers.</li>
        </ul>
        <p>There is no public registration. Admins create every account under <strong>Users &rarr; New user</strong>.</p>

        <h2>Per-server roles</h2>
        <p>Each server can grant a user one of three roles:</p>
        <table>
          <thead><tr><th>Role</th><th>Console</th><th>Files</th><th>Plugins</th><th>Backups</th><th>Settings</th></tr></thead>
          <tbody>
            <tr><td><code>viewer</code></td><td>read only</td><td>read only</td><td>no</td><td>no</td><td>no</td></tr>
            <tr><td><code>member</code></td><td>yes</td><td>yes</td><td>yes</td><td>yes</td><td>limited</td></tr>
            <tr><td><code>custom</code></td><td colSpan={5}>fine-grained per-permission toggles</td></tr>
          </tbody>
        </table>
        <p>Manage access per server in <strong>Server &rarr; Settings &rarr; Access</strong>, or bulk-assign in <strong>Users &rarr; edit user &rarr; server access</strong>.</p>

        <h2>What regular users can't do</h2>
        <ul>
          <li>Create servers (admin-only, enforced by the API).</li>
          <li>See nodes, templates, other users or unshared servers.</li>
          <li>Change resource allocations beyond their permissions.</li>
        </ul>

        <h2>Inviting people</h2>
        <ol>
          <li><strong>Users &rarr; New user</strong>: pick a username, display name and password.</li>
          <li>Optionally flag the account as admin.</li>
          <li>Open the user's <strong>server access</strong> and assign roles per server.</li>
          <li>Share the login. They land directly on their servers.</li>
        </ol>
        <p>Usernames are the login; there's no email requirement. Passwords can be reset anytime by an admin.</p>

        <div className="note blue"><strong>Tip:</strong> for a public community, create one user per trusted moderator and keep gameplay accounts separate.</div>
      </DocsLayout>
    </>
  );
}
