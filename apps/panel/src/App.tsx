import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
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

// Polls the API version and the served bundle hash; reloads the page when
// either changes so panel/API updates reach open sessions without a manual
// refresh. Baselines are captured on first successful check.
function useAutoReload(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let lastVersion = '';
    let lastAsset = '';
    const checkVersion = async () => {
      try {
        const r = await api.get<{ data: { version: string } }>('/api/v1/system/version');
        const v = r.data.version ?? '';
        if (lastVersion && v && v !== lastVersion) location.reload();
        if (v) lastVersion = v;
      } catch { /* API restarting mid-update */ }
    };
    const checkAsset = async () => {
      try {
        const res = await fetch(`/?ts=${Date.now()}`, { cache: 'no-store' });
        const html = await res.text();
        const m = html.match(/assets\/index-[\w-]+\.js/);
        const a = m ? m[0] : '';
        if (lastAsset && a && a !== lastAsset) location.reload();
        if (a) lastAsset = a;
      } catch { /* offline */ }
    };
    void checkVersion();
    void checkAsset();
    const t1 = setInterval(checkVersion, 20_000);
    const t2 = setInterval(checkAsset, 60_000);
    return () => { clearInterval(t1); clearInterval(t2); };
  }, [enabled]);
}

function Protected({ children }: { children: React.ReactNode }) {
  const { me, loading } = useAuth();
  useAutoReload(!!me);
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
