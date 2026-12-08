import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import logo from '../assets/nex-logo.png';

const links = [
  { to: '/features', label: 'Features' },
  { to: '/#games', label: 'Types' },
  { to: '/install', label: 'Install' },
  { to: '/docs', label: 'Docs' },
];

export function Nav() {
  const [open, setOpen] = useState(false);
  return (
    <nav className="nav">
      <div className="wrap nav-inner">
        <Link className="brand" to="/" onClick={() => setOpen(false)}>
          <img src={logo} alt="NexMCPanel logo" />
          <span>Nex<span className="brand-accent">MC</span>Panel</span>
        </Link>
        <button className="burger" aria-label="Menu" onClick={() => setOpen(!open)}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
        </button>
        <div className={`nav-links${open ? ' open' : ''}`}>
          {links.map((l) =>
            l.to.includes('#') ? (
              <a key={l.to} href={l.to} onClick={() => setOpen(false)}>{l.label}</a>
            ) : (
              <NavLink key={l.to} to={l.to} end={l.to === '/'} onClick={() => setOpen(false)}
                className={({ isActive }) => (isActive ? 'active' : '')}>
                {l.label}
              </NavLink>
            ),
          )}
          <a className="nav-cta" href="https://github.com/eliaslennig/NexMCPanel" target="_blank" rel="noopener">GitHub</a>
        </div>
      </div>
    </nav>
  );
}

export function Footer() {
  return (
    <footer>
      <div className="wrap foot-inner">
        <Link className="brand" to="/">
          <img src={logo} alt="" style={{ width: 20, height: 20, borderRadius: 5 }} />
          <span>Nex<span className="brand-accent">MC</span>Panel</span>
        </Link>
        <span className="foot-copy">Stop renting panels &middot; Open source &middot; Built with Go &amp; React</span>
        <div className="foot-links">
          <Link to="/features">Features</Link>
          <Link to="/install">Install</Link>
          <Link to="/docs">Docs</Link>
          <a href="https://github.com/eliaslennig/NexMCPanel" target="_blank" rel="noopener">GitHub</a>
        </div>
      </div>
    </footer>
  );
}
