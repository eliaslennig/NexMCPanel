import { PageHero } from '../components/ui';
import { Link } from 'react-router-dom';

const cards = [
  { to: '/install', icon: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3', title: 'Installation', desc: 'Requirements, the one-line installer, all options, what it sets up and your first server.', d: '' },
  { to: '/nodes', icon: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20', title: 'Adding nodes', desc: 'Enroll VPS, home labs or any Linux machine. Outbound agents, no port forwarding. NexRuntime built in, no Docker.', d: 'd1' },
  { to: '/users', icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75', title: 'Users & permissions', desc: 'Admin accounts, per-server roles and how to invite people to your community.', d: 'd2' },
  { to: '/backups', icon: 'M2 3h20v5H2zM4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4', title: 'Backups', desc: 'Snapshots with checksums, scheduled runs, retention and safe restores.', d: '' },
  { to: '/updating', icon: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5', title: 'Updating', desc: 'Auto-updates every 2 minutes, graceful server drain, rollback backups, manual override.', d: 'd1' },
  { to: '/troubleshooting', icon: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10', title: 'Troubleshooting', desc: 'Service logs, offline agents, servers that won\'t start and panel issues.', d: 'd2' },
  { to: '/development', icon: 'm16 18 6-6-6-6M8 6l-6 6 6 6', title: 'Development', desc: 'Stack overview, local setup, tests and how to contribute.', d: '' },
];

export default function Docs() {
  return (
    <>
      <PageHero kicker="Documentation" title="Everything about running NexMCPanel"
        sub="From a fresh VPS to a multi-node network. Pick a topic below." />
      <section style={{ paddingTop: 24 }}>
        <div className="wrap doc-index">
          {cards.map((c, i) => (
            <Link key={c.to} className={`doc-card reveal ${['', 'd1', 'd2'][i % 3]}`} to={c.to}>
              <div className="di-ic">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={c.icon} /></svg>
              </div>
              <div className="di-body">
                <h3>{c.title}</h3>
                <p>{c.desc}</p>
              </div>
            </Link>
          ))}
          <a className="doc-card reveal d1" href="https://github.com/eliaslennig/NexMCPanel/blob/main/docs/debian.md" target="_blank" rel="noopener">
            <div className="di-ic">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/></svg>
            </div>
            <div className="di-body">
              <h3>Manual install (repo)</h3>
              <p>Full manual guide on GitHub: source builds, systemd units, nginx, custom setups.</p>
            </div>
          </a>
        </div>
      </section>
      <section className="cta-band" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="cta-card reveal">
            <h2>Ready when you are</h2>
            <p>The fastest path is still one command.</p>
            <div className="hero-ctas">
              <Link className="btn btn-primary" to="/install">Install guide</Link>
              <a className="btn btn-ghost" href="https://github.com/eliaslennig/NexMCPanel" target="_blank" rel="noopener">GitHub</a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
