import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

const nav = [
  { to: '/', label: 'Overview', end: true },
  { to: '/servers', label: 'Game Servers' },
  { to: '/nodes', label: 'Nodes' },
  { to: '/templates', label: 'Templates' },
  { to: '/users', label: 'Users & Orgs' },
  { to: '/activity', label: 'Activity' },
  { to: '/settings', label: 'Settings' },
];

export default function Layout() {
  const { me, logout } = useAuth();
  return (
    <div className="flex h-full">
      <aside className="flex w-56 flex-col border-r border-[var(--color-border)] bg-[var(--color-panel)]">
        <div className="flex h-14 items-center gap-2 border-b border-[var(--color-border)] px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded bg-[var(--color-accent)] text-sm font-bold text-white">N</div>
          <span className="text-lg font-semibold tracking-wide">NEX</span>
        </div>
        <nav className="flex-1 space-y-0.5 p-2">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `block rounded-md px-3 py-2 text-sm transition-colors ${
                  isActive
                    ? 'bg-[var(--color-accent-dim)] text-white'
                    : 'text-[var(--color-muted)] hover:bg-[var(--color-panel2)] hover:text-[var(--color-text)]'
                }`
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-[var(--color-border)] p-3">
          <div className="mb-2 truncate text-sm text-[var(--color-text)]">{me?.display_name || me?.username}</div>
          <div className="mb-2 truncate text-xs text-[var(--color-muted)]">{me?.email}</div>
          <button
            onClick={logout}
            className="w-full rounded-md border border-[var(--color-border)] px-3 py-1.5 text-xs text-[var(--color-muted)] hover:text-[var(--color-text)]"
          >
            Sign out
          </button>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto p-6">
        <Outlet />
      </main>
    </div>
  );
}
