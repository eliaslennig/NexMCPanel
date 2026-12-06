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

// Hard-reloads the whole page on an interval, but pauses while the user is
// interacting (typing/clicking) and for 20s afterwards so in-progress form
// edits aren't wiped mid-keystroke. Interval is per-area: form-heavy pages
// (settings, file manager) get a slow cadence, live views get a fast one.
const RELOAD_IDLE_MS = 20_000;
// 0 = never auto-reload (interactive tabs: console stream, plugins browser,
// players manager). 60s = form-heavy pages. 3s = live views.
function reloadIntervalFor(pathname: string): number {
  // Pages with input/forms: never auto-reload.
  if (/^\/(settings|templates|users|nodes)(\/|$)/.test(pathname)) return 0;
  if (/\/servers\/[^/]+\/(console|players|plugins)(\/|$)/.test(pathname)) return 0;
  if (pathname.includes('/settings') || pathname.includes('/files') || pathname.includes('/properties')) return 60_000;
  return 3_000;
}
function useAutoReload(enabled: boolean, pathname: string) {
  const interval = reloadIntervalFor(pathname);
  useEffect(() => {
    if (!enabled || interval === 0) return;
    let lastInteraction = Date.now();
    let lastReload = 0;
    const mark = () => { lastInteraction = Date.now(); };
    const events = ['mousedown', 'keydown', 'input', 'touchstart', 'wheel'] as const;
    events.forEach((ev) => window.addEventListener(ev, mark, { passive: true, capture: true }));
    const t = setInterval(() => {
      const now = Date.now();
      // Never reload while a modal/overlay is open — it would destroy
      // in-progress input inside the dialog.
      if (document.querySelector('.modal-backdrop, [class*="fixed inset-0"]')) return;
      if (now - lastReload >= interval && now - lastInteraction > RELOAD_IDLE_MS) {
        lastReload = now;
        location.reload();
      }
    }, 3_000);
    return () => {
      clearInterval(t);
      events.forEach((ev) => window.removeEventListener(ev, mark, { capture: true }));
    };
  }, [enabled, interval]);
}

function Protected({ children }: { children: React.ReactNode }) {
  const { me, loading } = useAuth();
  const { pathname } = useLocation();
  useAutoReload(!!me, pathname);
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
