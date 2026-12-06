import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api/client';
import { useAuth } from './auth/AuthContext';
import Layout from './components/Layout';
import { ToastProvider } from './components/Toast';
import { Login } from './pages/Login';
import Setup from './pages/Setup';
import Dashboard from './pages/Dashboard';
import Servers from './pages/Servers';
import ServerDetail from './pages/ServerDetail';
import Networks from './pages/Networks';
import Nodes from './pages/Nodes';
import Templates from './pages/Templates';
import Activity from './pages/Activity';
import Settings from './pages/Settings';
import Updates from './pages/Updates';
import Users from './pages/Users';

import { startRefreshLoop } from './lib/refresh';

// Watches for actual panel/API updates (new bundle hash or API version) and
// reloads once — but only while the user is idle (no input for 20s) and no
// modal is open, so the reload lands as invisibly as possible.
function useUpdateWatcher(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let lastVersion = '';
    let lastAsset = '';
    let pending = false;
    let lastInteraction = Date.now();
    const mark = () => { lastInteraction = Date.now(); };
    const events = ['mousedown', 'keydown', 'input', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, mark, { passive: true, capture: true }));

    const idle = () =>
      document.hidden ||
      (Date.now() - lastInteraction > 20_000 &&
      !document.querySelector('.modal-backdrop, [class*="fixed inset-0"]'));

    const check = async () => {
      if (pending) {
        if (idle()) location.reload();
        return;
      }
      try {
        const r = await api.get<{ data: { version: string } }>('/api/v1/system/version');
        const v = r.data.version ?? '';
        if (lastVersion && v && v !== lastVersion) pending = true;
        if (v) lastVersion = v;
      } catch { /* API restarting mid-update */ }
      try {
        const res = await fetch(`/?ts=${Date.now()}`, { cache: 'no-store' });
        const m = (await res.text()).match(/assets\/index-[\w-]+\.js/);
        const a = m ? m[0] : '';
        if (lastAsset && a && a !== lastAsset) pending = true;
        if (a) lastAsset = a;
      } catch { /* offline */ }
      if (pending && idle()) location.reload();
    };
    void check();
    const t = setInterval(check, 15_000);
    return () => {
      clearInterval(t);
      events.forEach((ev) => window.removeEventListener(ev, mark, { capture: true }));
    };
  }, [enabled]);
}

// Periodic full reload every ~3.5min on read-only pages, deferred while the
// user is interacting (20s idle) or a modal is open. Form/input pages are
// excluded entirely so nothing typed is ever lost.
const RELOAD_INTERVAL_MS = 210_000;
const RELOAD_IDLE_MS = 20_000;
function reloadAllowed(pathname: string): boolean {
  if (/^\/(settings|templates|users|nodes)(\/|$)/.test(pathname)) return false;
  if (/\/servers\/[^/]+\/(console|players|plugins|settings|files|properties)(\/|$)/.test(pathname)) return false;
  return true;
}
function usePeriodicReload(enabled: boolean, pathname: string) {
  const allowed = reloadAllowed(pathname);
  useEffect(() => {
    if (!enabled || !allowed) return;
    let lastInteraction = Date.now();
    let lastReload = Date.now();
    const mark = () => { lastInteraction = Date.now(); };
    const events = ['mousedown', 'keydown', 'input', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, mark, { passive: true, capture: true }));
    const t = setInterval(() => {
      if (Date.now() - lastReload < RELOAD_INTERVAL_MS) return;
      // Tab not visible → nobody sees the reload, do it immediately.
      if (document.hidden) {
        lastReload = Date.now();
        location.reload();
        return;
      }
      if (Date.now() - lastInteraction < RELOAD_IDLE_MS) return;
      if (document.querySelector('.modal-backdrop, [class*="fixed inset-0"]')) return;
      lastReload = Date.now();
      location.reload();
    }, 5_000);
    return () => {
      clearInterval(t);
      events.forEach((ev) => window.removeEventListener(ev, mark, { capture: true }));
    };
  }, [enabled, allowed]);
}

function Protected({ children }: { children: React.ReactNode }) {
  const { me, loading } = useAuth();
  const { pathname } = useLocation();
  useUpdateWatcher(!!me);
  usePeriodicReload(!!me, pathname);
  useEffect(() => { if (me) startRefreshLoop(); }, [me]);
  if (loading) {
    return <div className="flex h-full items-center justify-center text-[var(--color-muted)]">Loading…</div>;
  }
  if (!me) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export default function App() {
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);

  useEffect(() => {
    api.get<{ data: { needs_setup: boolean } }>('/api/v1/setup')
      .then((r) => setNeedsSetup(r.data.needs_setup))
      .catch(() => setNeedsSetup(false));
  }, []);

  if (needsSetup === null) {
    return <div className="flex h-full items-center justify-center text-[var(--color-muted)]">Loading…</div>;
  }

  // First run: only the setup screen exists, it creates the admin account.
  if (needsSetup) {
    return (
      <Routes>
        <Route path="*" element={<Setup />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/"
        element={
          <Protected>
            <ToastProvider>
              <Layout />
            </ToastProvider>
          </Protected>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="servers" element={<Servers />} />
        <Route path="servers/:id" element={<ServerDetail />} />
        <Route path="servers/:id/:tab" element={<ServerDetail />} />
        <Route path="servers/:id/files/*" element={<ServerDetail />} />
        <Route path="networks" element={<Networks />} />
        <Route path="nodes" element={<Nodes />} />
        <Route path="templates" element={<Templates />} />
        <Route path="users" element={<Users />} />
        <Route path="activity" element={<Activity />} />
        <Route path="updates" element={<Updates />} />
        <Route path="settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
