import { PageHero, Term } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';
import { Link } from 'react-router-dom';
import { RELEASES_URL } from '../config';

const INSTALL_CMD = `curl -fsSL ${RELEASES_URL}/install.sh | sudo bash -s -- --release-base ${RELEASES_URL}`;

const options: [string, string, string, string][] = [
  ['--admin-user NAME', 'ADMIN_USER', 'admin', 'First admin username'],
  ['--admin-pass PASS', 'ADMIN_PASS', 'random', 'First admin password (printed once if unset)'],
  ['--public-url URL', 'PUBLIC_URL', 'http://<public-ip>', 'Panel URL agents connect to. Use a domain for automatic HTTPS.'],
  ['--version TAG', 'NEX_VERSION', 'latest', 'Release tag to install'],
  ['--release-base URL', 'NEX_RELEASE_BASE', 'GitHub releases', 'Binary source (for mirrors/self-hosting)'],
  ['SKIP_NODE=1', 'SKIP_NODE', 'off', "Don't enroll this machine as a game node"],
  ['SKIP_CADDY=1', 'SKIP_CADDY', 'off', "Don't install/configure the web server"],
];

const installerSteps = [
  'Installs postgresql, runc, caddy, python3 — no Docker required.',
  'Creates the nex system user; the node agent itself runs as root.',
  'Downloads nex-api, nex-cli, nex-agent, nex-shim from the release (or uses binaries next to the script).',
  'Creates database nex and role, writes /etc/nex/api.env.',
  'Installs the systemd unit nex-api (API plus embedded job scheduler).',
  'Serves the panel via Caddy on port 80/443, proxying /api to nex-api.',
  'Creates the first admin account and enrolls the machine as a node (nex-agent).',
  'Game servers run on NexRuntime — our own container runtime — with images pulled into its own store on first start.',
];

export default function Install() {
  return (
    <>
      <PageHero kicker="Installation" title="Up and running in about two minutes"
        sub="One command on a fresh Debian or Ubuntu machine installs the entire stack." />
      <DocsLayout>
        <h2 id="requirements">Requirements</h2>
        <ul>
          <li><strong>OS:</strong> Debian 11+/12 or Ubuntu 22.04+ (the installer supports Debian/Ubuntu).</li>
          <li><strong>Panel host:</strong> minimum 1 vCPU and 1 GB RAM for the panel itself; 2 GB recommended.</li>
          <li><strong>Game nodes:</strong> any Debian/Ubuntu machine — NexRuntime is built in, only <code>runc</code> is required (the installer adds it). RAM depends on how many servers you run.</li>
          <li><strong>Ports:</strong> <code>80</code> and <code>443</code> for the panel (Caddy handles HTTP and auto-TLS).</li>
          <li><strong>Outbound:</strong> nodes only need outbound HTTPS/WebSocket. No inbound ports or port forwarding.</li>
        </ul>

        <h2 id="install">Quick install</h2>
        <p>On a fresh Debian/Ubuntu machine, as root:</p>
        <div style={{ margin: '14px 0' }}>
          <Term title="terminal" command={INSTALL_CMD}>
            <pre><span className="p">$</span> <span className="hl">{INSTALL_CMD}</span></pre>
          </Term>
        </div>
        <p>Or download it first if you prefer to inspect before running:</p>
        <pre><code>{`curl -fsSLO ${RELEASES_URL}/install.sh
sudo bash install.sh --release-base ${RELEASES_URL}`}</code></pre>

        <h3>Options</h3>
        <p>Pass them as flags or environment variables:</p>
        <table>
          <thead><tr><th>Option</th><th>Env var</th><th>Default</th><th>Description</th></tr></thead>
          <tbody>
            {options.map((o) => (
              <tr key={o[0]}><td><code>{o[0]}</code></td><td><code>{o[1]}</code></td><td><code>{o[2]}</code></td><td>{o[3]}</td></tr>
            ))}
          </tbody>
        </table>

        <div className="note blue"><strong>Tip:</strong> for a domain, run with{' '}
          <code>PUBLIC_URL=https://panel.example.com</code>. Caddy obtains a Let's Encrypt
          certificate automatically.</div>

        <h3>What the installer does</h3>
        <ol>{installerSteps.map((s) => <li key={s}>{s}</li>)}</ol>

        <h2 id="first-steps">First steps</h2>
        <ol>
          <li>Open the panel URL shown at the end of the install. Log in with the admin credentials (or the random password printed once).</li>
          <li>Go to <strong>Servers &rarr; New server</strong>, pick a template, choose a version and set RAM/CPU.</li>
          <li>The agent installs and starts the server. Watch progress in the job feed. First Paper install takes about 1-2 minutes.</li>
          <li>Open the server's <strong>Console</strong> tab to watch it boot, then connect with your Minecraft client.</li>
        </ol>

        <h2 id="templates">Server types</h2>
        <p>Templates resolve versions live from upstream APIs (Mojang, PaperMC, PurpurMC, Fabric meta, project Maven repos, GitHub):</p>
        <table>
          <thead><tr><th>Category</th><th>Types</th></tr></thead>
          <tbody>
            <tr><td>Minecraft Java</td><td>Vanilla, Paper, Purpur, Folia, Fabric, Forge, NeoForge, Spigot, Quilt</td></tr>
            <tr><td>Bedrock</td><td>Minecraft Bedrock (Geyser-compatible setups via plugins)</td></tr>
            <tr><td>Proxies</td><td>Velocity, Waterfall, Travertine, BungeeCord, for networks and lobbies</td></tr>
          </tbody>
        </table>
        <p>Every type accepts <code>latest</code> or a specific version like <code>1.21.4</code>. Installer-based types (Forge, NeoForge, Spigot, Quilt) run their installers in a throwaway Java container on NexRuntime — no Docker anywhere in the stack.</p>

        <div className="note"><strong>Next:</strong> want servers on more machines? See <Link to="/nodes">Adding nodes</Link>. Want to share access? See <Link to="/users">Users &amp; permissions</Link>.</div>
      </DocsLayout>
    </>
  );
}
