import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthContext';
import { Avatar, ThemeToggle } from './ui';
import {
  IconActivity, IconDashboard, IconGamepad, IconLogout, IconNetwork, IconNode,
  IconSettings, IconTemplate, IconUsers,
} from './icons';

const nav = [
  { to: '/', key: 'nav.overview', icon: IconDashboard, end: true, section: 'manage' },
  { to: '/servers', key: 'nav.servers', icon: IconGamepad, section: 'manage' },
  { to: '/nodes', key: 'nav.nodes', icon: IconNode, section: 'manage' },
  { to: '/networks', key: 'nav.networks', icon: IconNetwork, section: 'manage' },
  { to: '/templates', key: 'nav.templates', icon: IconTemplate, section: 'manage' },
  { to: '/users', key: 'nav.users', icon: IconUsers, section: 'system', adminOnly: true },
  { to: '/activity', key: 'nav.activity', icon: IconActivity, section: 'system' },
  { to: '/settings', key: 'nav.settings', icon: IconSettings, section: 'system' },
] as const;

export default function Layout() {
  const { t } = useTranslation();
  const { me, logout } = useAuth();
  const displayName = me?.display_name || me?.username || '';
  return (
    <div className="flex h-full">
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/80 backdrop-blur">
        {/* Brand */}
        <div className="flex h-16 items-center gap-3 border-b border-[var(--color-border-soft)] px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--color-accent)] to-[var(--color-purple)] text-sm font-extrabold text-white shadow-lg shadow-[rgba(91,140,255,0.3)]">
            N
          </div>
          <div className="-mt-0.5">
            <div className="text-[14px] font-bold leading-tight tracking-wide">NexMCPanel</div>
            <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--color-faint)]">{t('brand.tagline')}</div>
          </div>
          <div className="ml-auto"><ThemeToggle /></div>
        </div>

        {/* Nav */}
        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {(['manage', 'system'] as const).map((section, si) => {
            const items = nav.filter((n) => n.section === section && (!('adminOnly' in n) || me?.is_admin));
            if (items.length === 0) return null;
            return (
              <div key={section}>
                <div className={`px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--color-faint)] ${si === 0 ? 'pt-1' : 'pt-4'}`}>
                  {section === 'manage' ? t('nav.sectionManage') : t('nav.sectionSystem')}
                </div>
                {items.map((n) => (
                  <NavLink key={n.to} to={n.to} end={'end' in n ? n.end : undefined}
                    className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                    <n.icon width={17} height={17} /> {t(n.key)}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>

        {/* User footer */}
        <div className="border-t border-[var(--color-border-soft)] p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
            <Avatar name={displayName} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold">{displayName}</div>
              <div className="truncate text-[11px] text-[var(--color-faint)]">
                {me?.username}
              </div>
            </div>
            <button
              onClick={logout}
              title={t('common.signOut')}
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
