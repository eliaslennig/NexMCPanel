import { Link } from 'react-router-dom';
import { Term, CopyButton } from '../components/ui';
import { games } from '../data/games';
import { RELEASES_URL } from '../config';

const INSTALL_CMD = `curl -fsSL ${RELEASES_URL}/install.sh | sudo bash -s -- --release-base ${RELEASES_URL}`;

const features = [
  { to: '/features#console', icon: 'M4 17l6-6-6-6M12 19h8', title: 'Live console', desc: 'Real-time Minecraft console with color codes, command history and error/chat filtering.', d: '' },
  { to: '/features#files', icon: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.2 3.9A2 2 0 0 0 7.51 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z', title: 'Files & worlds', desc: 'Browse, edit, upload and drag-and-drop files. Recursive search and multi-delete included.', d: 'd1' },
  { to: '/features#plugins', icon: 'm19.5 8.5-13 13a2.12 2.12 0 0 1-3-3l13-13 3-3 3 3-3 3ZM21 2l-9.6 9.6', title: 'Plugin browser', desc: 'Search and install plugins straight from Modrinth, with update detection.', d: 'd2' },
  { to: '/features#backups', icon: 'M2 3h20v5H2zM4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4', title: 'Backups', desc: 'One-click .tar.gz snapshots with checksums, retention and scheduled runs.', d: '' },
  { to: '/features#stats', icon: 'M22 12h-4l-3 9L9 3l-3 9H2', title: 'Live stats', desc: 'Per-server CPU, RAM and disk with history sparklines. Node metrics too.', d: 'd1' },
  { to: '/features#nodes', icon: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20', title: 'Multi-node', desc: 'Servers across as many machines as you want. Agents dial out, no open ports.', d: 'd2' },
  { to: '/features#users', icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75', title: 'Users & permissions', desc: 'Per-server access roles. Admin-only creation, RAM limits per node.', d: '' },
  { to: '/features#isolation', icon: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10', title: 'Own container runtime', desc: 'NexRuntime — our own runtime with per-server isolation and resource limits. No Docker needed.', d: 'd1' },
];

const steps = [
  { n: '01', title: 'Run the installer', desc: 'One command on any Debian/Ubuntu VPS. It installs PostgreSQL, runc, Caddy and all services, including the first admin account.' },
  { n: '02', title: 'Create a server', desc: 'Pick a template (Paper, Fabric, Velocity…), choose a version, set RAM and CPU. The node agent installs and starts it automatically.' },
  { n: '03', title: 'Invite your friends', desc: 'Add users in the panel and grant them access to their servers. They get console, files, plugins and backups, scoped to what you allow.' },
];

function Icon({ d }: { d: string }) {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export default function Home() {
  return (
    <>
      <header className="hero">
        <div className="hero-grid"></div>
        <div className="hero-glow"></div>
        <div className="wrap hero-inner">
          <div className="hero-badge reveal">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z"/></svg>
            Stop renting panels &middot; Open source &middot; Self-hosted &middot; Own container runtime
          </div>
          <h1 className="reveal d1">Your own <span className="grad">Minecraft server panel</span></h1>
          <p className="sub reveal d2">
            Deploy, monitor and manage Minecraft servers across one or many nodes.
            Live console, file manager, plugin browser, backups and real-time stats
            in a single lightweight install. Run NexMCPanel, not someone else's panel.
          </p>
          <div className="hero-ctas reveal d3">
            <Link className="btn btn-primary" to="/install">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>
              Install now
            </Link>
            <Link className="btn btn-ghost" to="/features">
              Explore features
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
            </Link>
          </div>

          <div className="reveal d4" style={{ marginTop: 56, maxWidth: 720, marginLeft: 'auto', marginRight: 'auto' }}>
            <Term title="install.sh · Debian / Ubuntu" command={INSTALL_CMD}>
              <pre>
                <span className="p">$</span> <span className="hl">{INSTALL_CMD}</span>
                {'\n\n'}
                <span className="c"># installs PostgreSQL, runc &amp; Caddy — no Docker</span>
                {'\n'}
                <span className="c"># sets up nex-api + nex-agent as systemd services</span>
                {'\n'}
                <span className="c"># enrolls this machine as a node, done in ~2 minutes</span>
                {'\n\n'}
                <span className="ok">&#10003; Panel:   http://&lt;your-server-ip&gt;</span>
                {'\n'}
                <span className="ok">&#10003; Admin:   admin  (password shown once)</span>
              </pre>
            </Term>
          </div>
        </div>
      </header>

      <section id="features">
        <div className="wrap">
          <div className="sec-head reveal">
            <div className="kicker">Features</div>
            <h2>Everything a game panel needs. Nothing it doesn't.</h2>
            <p>Built for Minecraft first, without billing bloat or complexity you never asked for.</p>
          </div>
          <div className="grid">
            {features.map((f) => (
              <Link key={f.title} className={`card reveal ${f.d}`} to={f.to} style={{ color: 'inherit' }}>
                <div className="ic"><Icon d={f.icon} /></div>
                <h3>{f.title}</h3>
                <p>{f.desc}</p>
              </Link>
            ))}
          </div>
          <div className="reveal" style={{ textAlign: 'center', marginTop: 36 }}>
            <Link className="btn btn-ghost" to="/features">
              All features in detail
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
            </Link>
          </div>
        </div>
      </section>

      <section id="games" className="alt">
        <div className="wrap">
          <div className="sec-head reveal">
            <div className="kicker">Supported</div>
            <h2>14 server types, all versioned</h2>
            <p>Install <code className="inline-code">latest</code> or any specific version, resolved live from upstream APIs.</p>
          </div>
          <div className="games">
            {games.map((g, i) => (
              <Link key={g.name} className={`game-chip reveal ${['', 'd1', 'd2', 'd3'][i % 4]}`} to="/install#templates">
                <img src={g.img} alt="" />{g.name}
                {g.note && <small>{g.note}</small>}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section>
        <div className="wrap">
          <div className="sec-head reveal">
            <div className="kicker">How it works</div>
            <h2>Up and running in minutes</h2>
          </div>
          <div className="steps">
            {steps.map((s, i) => (
              <div key={s.n} className={`step reveal ${['', 'd1', 'd2'][i]}`}>
                <div className="num">{s.n}</div>
                <h3>{s.title}</h3>
                <p>{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="cta-band alt">
        <div className="wrap">
          <div className="cta-card reveal">
            <h2>Stop renting panels. Host your own.</h2>
            <p>Free, open source and yours. No per-slot fees, no feature gates, no vendor lock-in.</p>
            <div className="hero-ctas">
              <Link className="btn btn-primary" to="/install">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>
                Get started
              </Link>
              <a className="btn btn-ghost" href="https://github.com/eliaslennig/NexMCPanel" target="_blank" rel="noopener">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55v-2.17c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.75 2.69 1.25 3.34.95.1-.74.4-1.25.72-1.53-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>
                Star on GitHub
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
