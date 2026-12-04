import { FormEvent, ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, ErrorBox, Field, Input } from '../components/ui';
import { IconEye, IconEyeOff, IconLock, IconMail, IconUser } from '../components/icons';

// ---- shared auth shell ------------------------------------------------------

function AuthShell({ title, subtitle, children, footer }: {
  title: string; subtitle: string; children: ReactNode; footer: ReactNode;
}) {
  return (
    <div className="relative flex h-full items-center justify-center overflow-hidden p-6">
      {/* ambient orbs */}
      <div className="auth-orb left-[8%] top-[12%] h-72 w-72 bg-[var(--color-accent)] opacity-[0.13]" />
      <div className="auth-orb bottom-[10%] right-[6%] h-80 w-80 bg-[var(--color-purple)] opacity-[0.1]" />
      <div className="auth-orb left-1/2 top-1/2 h-64 w-[500px] -translate-x-1/2 -translate-y-1/2 bg-[var(--color-accent)] opacity-[0.05]" />

      <div className="fade-in relative w-full max-w-[400px]">
        <div className="mb-8 flex flex-col items-center gap-3.5">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--color-accent)] via-[#6d8dff] to-[var(--color-purple)] shadow-2xl shadow-[rgba(91,140,255,0.35)] ring-1 ring-white/10">
            <span className="text-2xl font-extrabold tracking-tight text-white drop-shadow">N</span>
          </div>
          <div className="text-center">
            <div className="text-xl font-bold tracking-[0.28em]">NEX</div>
            <div className="mt-1 text-xs font-medium uppercase tracking-[0.14em] text-[var(--color-faint)]">Game server platform</div>
          </div>
        </div>

        <div className="auth-card p-7">
          <h2 className="text-lg font-bold tracking-tight">{title}</h2>
          <p className="mb-6 mt-1 text-sm text-[var(--color-muted)]">{subtitle}</p>
          {children}
        </div>

        <p className="mt-6 text-center text-[13px] text-[var(--color-muted)]">{footer}</p>
      </div>
    </div>
  );
}

// ---- icon input --------------------------------------------------------------

function AuthInput({ icon, type = 'text', ...props }: {
  icon: ReactNode; type?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  const isPw = type === 'password';
  return (
    <div className="input-wrap">
      {icon}
      <Input
        {...props}
        type={isPw && show ? 'text' : type}
      />
      {isPw && (
        <button type="button" className="input-icon-right" onClick={() => setShow(!show)} tabIndex={-1}
          aria-label={show ? 'Hide password' : 'Show password'}>
          {show ? <IconEyeOff width={16} height={16} /> : <IconEye width={16} height={16} />}
        </button>
      )}
    </div>
  );
}

// ---- pages -------------------------------------------------------------------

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
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to manage your game servers"
      footer={<>No account? <Link to="/register" className="font-semibold text-[var(--color-accent-bright)] hover:underline">Create one</Link></>}
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email or username">
          <AuthInput icon={<IconMail width={16} height={16} />} placeholder="you@example.com"
            value={login} onChange={(e) => setLogin(e.target.value)} required autoFocus autoComplete="username" />
        </Field>
        <Field label="Password">
          <AuthInput icon={<IconLock width={16} height={16} />} type="password" placeholder="••••••••"
            value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        </Field>
        <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5 text-[15px]">
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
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
    <AuthShell
      title="Create your account"
      subtitle="A personal organization is created automatically"
      footer={<>Already registered? <Link to="/login" className="font-semibold text-[var(--color-accent-bright)] hover:underline">Sign in</Link></>}
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <AuthInput icon={<IconMail width={16} height={16} />} type="email" placeholder="you@example.com"
            value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Username">
            <AuthInput icon={<IconUser width={16} height={16} />} placeholder="username"
              value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" />
          </Field>
          <Field label="Display name" hint="Optional">
            <Input placeholder="Your name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </Field>
        </div>
        <Field label="Password">
          <AuthInput icon={<IconLock width={16} height={16} />} type="password" placeholder="Min. 8 characters"
            value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
        <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5 text-[15px]">
          {busy ? 'Creating…' : 'Create account'}
        </Button>
      </form>
    </AuthShell>
  );
}
