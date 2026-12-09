import { Link } from 'react-router-dom';
import { games } from '../data/games';
import shot from '../assets/panel-screenshot.png';

const features = [
  { label: '14 server types', value: 'Paper, Fabric, Velocity, NeoForge, Purpur, Pufferfish, Folia…' },
  { label: 'Unprivileged containers', value: 'uid 1001000, own netns, seccomp, no Docker' },
  { label: 'Real-time console', value: 'Color codes, command history, chat filtering' },
  { label: 'File manager', value: 'Drag-and-drop, recursive search, multi-delete' },
  { label: 'Modrinth plugins', value: 'Search, install, update detection' },
  { label: 'Backups', value: '.tar.gz with SHA-256, scheduled runs' },
  { label: 'Live stats', value: 'CPU, RAM, disk per server, node metrics' },
  { label: 'Multi-node', value: 'Any Debian/Ubuntu machine, outbound WebSocket' },
];

const steps = [
  { title: 'Run the installer', desc: 'One command on Debian/Ubuntu. Installs PostgreSQL, runc, Caddy and all services.' },
  { title: 'Create a server', desc: 'Pick a template, set RAM and CPU. The node agent installs and starts it.' },
  { title: 'Add users', desc: 'Grant access to specific servers with viewer, member or custom permissions.' },
];



export default function Home() {
  return (
    <>
      <header className="hero">
        <div className="wrap">
          <div className="hero-eyebrow eyebrow reveal">Self-hosted &middot; Open source &middot; Own container runtime</div>
          <h1 className="reveal d1">The Minecraft server panel you actually own</h1>
          <p className="sub reveal d2">
            Deploy, monitor and manage Minecraft servers on one machine or many.
            Live console, file manager, plugin browser, backups and real-time stats
            in a single lightweight install.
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

          <img className="shot reveal d4" src={shot} alt="NexMCPanel server overview" />
        </div>
      </header>

      <section id="games" className="alt">
        <div className="wrap">
          <div className="sec-head reveal">
            <h2>14 Minecraft server types</h2>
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

      <section id="features">
        <div className="wrap">
          <div className="sec-head reveal">
            <h2>Runtime and panel features</h2>
          </div>
          <div className="spec-list">
            {features.map((f, i) => (
              <div key={i} className={`spec-row reveal ${['', 'd1', 'd2'][i % 3]}`}>
                <span className="spec-label">{f.label}</span>
                <span className="spec-value">{f.value}</span>
              </div>
            ))}
          </div>
          <div className="reveal" style={{ marginTop: 28 }}>
            <Link className="btn btn-ghost" to="/features">
              All features in detail
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
            </Link>
          </div>
        </div>
      </section>

      <section>
        <div className="wrap">
          <div className="sec-head reveal">
            <h2>Install, create servers, add users</h2>
          </div>
          <div className="steps">
            {steps.map((s, i) => (
              <div key={i} className={`step reveal ${['', 'd1', 'd2'][i]}`}>
                <h3>{s.title}</h3>
                <p>{s.desc}</p>
                {i < steps.length - 1 && (
                  <div className="step-arrow" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12h14M12 5l7 7-7 7"/>
                    </svg>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="cta-band alt">
        <div className="wrap">
          <div className="cta-card reveal">
            <h2>Install NexMCPanel</h2>
            <div className="hero-ctas">
              <Link className="btn btn-primary" to="/install">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>
                Install
              </Link>
              <a className="btn btn-ghost" href="https://github.com/eliaslennig/NexMCPanel" target="_blank" rel="noopener">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55v-2.17c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.75 2.69 1.25 3.34.95.1-.74.4-1.25.72-1.53-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>
                GitHub
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
