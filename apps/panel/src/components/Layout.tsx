import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { Avatar, ThemeToggle } from './ui';
import {
  IconActivity, IconDashboard, IconGamepad, IconLogout, IconNode,
  IconSettings, IconTemplate, IconUsers,
} from './icons';

const nav = [
  { to: '/', label: 'Overview', icon: IconDashboard, end: true },
  { to: '/servers', label: 'Game Servers', icon: IconGamepad },
  { to: '/nodes', label: 'Nodes', icon: IconNode },
  { to: '/templates', label: 'Game Templates', icon: IconTemplate },
  { to: '/users', label: 'Users & Orgs', icon: IconUsers },
  { to: '/activity', label: 'Activity', icon: IconActivity },
  { to: '/settings', label: 'Settings', icon: IconSettings },
];

export default function Layout() {
  const { me, logout } = useAuth();
  const displayName = me?.display_name || me?.username || '';
  return (
    <div className="flex h-full">
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/80 backdrop-blur">
        {/* Brand */}
        <div className="flex h-16 items-center gap-2.5 border-b border-[var(--color-border-soft)] px-5">
          <div className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--color-accent)] to-[var(--color-purple)] shadow-lg shadow-[rgba(91,140,255,0.3)]">
            <span className="text-sm font-extrabold tracking-tight text-white">N</span>
          </div>
          <div>
            <div className="text-[15px] font-bold tracking-[0.18em]">NEX</div>
            <div className="-mt-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--color-faint)]">Game panel</div>
          </div>
          <div className="ml-auto"><ThemeToggle /></div>
        </div>

        {/* Nav */}
        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          <div className="px-3 pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--color-faint)]">Manage</div>
          {nav.slice(0, 4).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <n.icon width={17} height={17} /> {n.label}
            </NavLink>
          ))}
          <div className="px-3 pb-2 pt-4 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--color-faint)]">System</div>
          {nav.slice(4).map((n) => (
            <NavLink key={n.to} to={n.to}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <n.icon width={17} height={17} /> {n.label}
            </NavLink>
          ))}
        </nav>

        {/* User footer */}
        <div className="border-t border-[var(--color-border-soft)] p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
            <Avatar name={displayName} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold">{displayName}</div>
              <div className="truncate text-[11px] text-[var(--color-faint)]">
                {me?.organizations?.[0]?.name ?? me?.email}
              </div>
            </div>
            <button
              onClick={logout}
              title="Sign out"
              className="rounded-md p-1.5 text-[var(--color-muted)] transition-colors hover:bg-[var(--color-panel2)] hover:text-[var(--color-danger)]"
            >
              <IconLogout width={16} height={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1400px] p-6 lg:p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
