import { FormEvent, ReactNode, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, ErrorBox, Field, Input } from '../components/ui';
import { IconEye, IconEyeOff, IconLock, IconMail } from '../components/icons';

// ---- shared auth shell ------------------------------------------------------

export function AuthShell({ title, subtitle, children, footer }: {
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
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--color-accent)] via-[#6d8dff] to-[var(--color-purple)] text-2xl font-extrabold tracking-tight text-white shadow-2xl shadow-[rgba(91,140,255,0.35)] ring-1 ring-white/10">
            N
          </div>
          <div className="text-center">
            <div className="text-xl font-bold tracking-[0.14em]">NexMCPanel</div>
            <div className="mt-1 text-xs font-medium uppercase tracking-[0.14em] text-[var(--color-faint)]">Minecraft server panel</div>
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

export function AuthInput({ icon, type = 'text', ...props }: {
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
      subtitle="Sign in to manage your Minecraft servers"
      footer={<>Accounts are managed by your administrator.</>}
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
