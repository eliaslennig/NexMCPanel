import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, ErrorBox, Input } from '../components/ui';

export default function Login() {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { refresh } = useAuth();
  const nav = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/v1/auth/login', { login, password });
      await refresh();
      nav('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center">
      <Card className="w-full max-w-sm p-8">
        <div className="mb-6 flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-[var(--color-accent)] font-bold text-white">N</div>
          <h1 className="text-xl font-semibold">NEX</h1>
        </div>
        <h2 className="mb-4 text-sm text-[var(--color-muted)]">Sign in to your account</h2>
        {error && <div className="mb-4"><ErrorBox message={error} /></div>}
        <form onSubmit={submit} className="space-y-3">
          <Input placeholder="Email or username" value={login} onChange={(e) => setLogin(e.target.value)} required autoFocus />
          <Input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <Button type="submit" variant="primary" disabled={busy} className="w-full">
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
        <p className="mt-4 text-center text-xs text-[var(--color-muted)]">
          No account? <Link to="/register" className="text-[var(--color-accent)]">Register</Link>
        </p>
      </Card>
    </div>
  );
}
