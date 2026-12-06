import { ReactNode } from 'react';
import { Link } from 'react-router-dom';

const items = [
  { to: '/docs', label: 'All docs' },
  { to: '/install', label: 'Install', sub: true },
  { to: '/nodes', label: 'Adding nodes' },
  { to: '/users', label: 'Users & permissions' },
  { to: '/backups', label: 'Backups' },
  { to: '/updating', label: 'Updating' },
  { to: '/troubleshooting', label: 'Troubleshooting' },
  { to: '/development', label: 'Development' },
];

export function DocsNav() {
  return (
    <aside className="docs-nav">
      {items.map((i) => (
        <Link key={i.to} to={i.to} className={i.sub ? 'sub' : ''}>{i.label}</Link>
      ))}
    </aside>
  );
}

export function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <section style={{ paddingTop: 20 }}>
      <div className="wrap docs-grid">
        <DocsNav />
        <div className="doc">{children}</div>
      </div>
    </section>
  );
}
