import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import logo from '../assets/nex-logo.png';
import { useAuth } from '../auth/AuthContext';
import { Avatar } from './ui';
import {
  IconActivity, IconDashboard, IconGamepad, IconLogout, IconNetwork, IconNode,
  IconRefresh, IconSettings, IconTemplate, IconUsers, IconX,
} from './icons';

const nav = [
  { to: '/', key: 'nav.overview', icon: IconDashboard, end: true, section: 'manage' },
  { to: '/servers', key: 'nav.servers', icon: IconGamepad, section: 'manage' },
  { to: '/nodes', key: 'nav.nodes', icon: IconNode, section: 'manage' },
  { to: '/networks', key: 'nav.networks', icon: IconNetwork, section: 'manage' },
  { to: '/templates', key: 'nav.templates', icon: IconTemplate, section: 'manage' },
  { to: '/users', key: 'nav.users', icon: IconUsers, section: 'system', adminOnly: true },
  { to: '/activity', key: 'nav.activity', icon: IconActivity, section: 'system' },
  { to: '/updates', key: 'nav.updates', icon: IconRefresh, section: 'system', adminOnly: true },
  { to: '/settings', key: 'nav.settings', icon: IconSettings, section: 'system' },
] as const;

export default function Layout() {
  const { t } = useTranslation();
  const { me, logout } = useAuth();
  const displayName = me?.display_name || me?.username || '';
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="flex h-full">
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[232px] shrink-0 flex-col border-r border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/80 backdrop-blur transition-transform lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand */}
        <div className="flex h-16 items-center justify-between gap-3 border-b border-[var(--color-border-soft)] px-5">
          <div className="flex items-center gap-3">
            <img src={logo} alt="NexMCPanel" className="h-8 w-8 rounded-lg object-contain" />
            <div className="-mt-0.5">
              <div className="text-[14px] font-bold leading-tight tracking-wide">NexMCPanel</div>
            </div>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden rounded-md p-1.5 text-[var(--color-muted)] hover:bg-[var(--color-panel2)] hover:text-[var(--color-text)]"
          >
            <IconX width={18} height={18} />
          </button>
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
                  <NavLink
                    key={n.to}
                    to={n.to}
                    end={'end' in n ? n.end : undefined}
                    className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => setMobileMenuOpen(false)}
                  >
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

      {/* Main content */}
      <main className="flex-1 overflow-y-auto">
        {/* Mobile header */}
        <div className="flex h-16 items-center justify-between border-b border-[var(--color-border-soft)] px-4 lg:hidden">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-1.5 text-[var(--color-muted)] hover:bg-[var(--color-panel2)] hover:text-[var(--color-text)]"
            >
              <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12h18M3 6h18M3 18h18" />
              </svg>
            </button>
            <img src={logo} alt="NexMCPanel" className="h-7 w-7 rounded-lg object-contain" />
            <div className="text-[13px] font-bold">NexMCPanel</div>
          </div>
        </div>

        <div className="mx-auto max-w-[1400px] p-4 lg:p-6 xl:p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
