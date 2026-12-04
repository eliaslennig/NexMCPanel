import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, ErrorBox, Field, Input } from '../components/ui';

function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--color-accent)] to-[var(--color-purple)] shadow-xl shadow-[rgba(91,140,255,0.25)]">
            <span className="text-xl font-extrabold tracking-tight text-white">N</span>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold tracking-[0.2em]">NEX</div>
            <div className="text-xs text-[var(--color-faint)]">Game server management platform</div>
          </div>
        </div>
        <Card className="p-6">{children}</Card>
      </div>
    </div>
  );
}

export function Login() {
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
    <AuthShell>
      <h2 className="mb-1 text-base font-semibold">Welcome back</h2>
      <p className="mb-5 text-sm text-[var(--color-muted)]">Sign in to manage your game servers</p>
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Email or username">
          <Input placeholder="you@example.com" value={login} onChange={(e) => setLogin(e.target.value)} required autoFocus />
        </Field>
        <Field label="Password">
          <Input type="password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5">
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-5 text-center text-xs text-[var(--color-muted)]">
        No account? <Link to="/register" className="font-medium text-[var(--color-accent-bright)] hover:underline">Create one</Link>
      </p>
    </AuthShell>
  );
}

export function Register() {
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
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
      await api.post('/api/v1/auth/register', { email, username, display_name: displayName, password });
      await refresh();
      nav('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h2 className="mb-1 text-base font-semibold">Create your account</h2>
      <p className="mb-5 text-sm text-[var(--color-muted)]">A personal organization is created automatically</p>
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Email">
          <Input placeholder="you@example.com" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label="Username">
          <Input placeholder="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </Field>
        <Field label="Display name" hint="Optional">
          <Input placeholder="Your name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="Password">
          <Input type="password" placeholder="Min. 8 characters" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
        </Field>
        <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5">
          {busy ? 'Creating…' : 'Create account'}
        </Button>
      </form>
      <p className="mt-5 text-center text-xs text-[var(--color-muted)]">
        Already registered? <Link to="/login" className="font-medium text-[var(--color-accent-bright)] hover:underline">Sign in</Link>
      </p>
    </AuthShell>
  );
}
