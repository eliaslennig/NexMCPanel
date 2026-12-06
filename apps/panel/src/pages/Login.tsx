import { FormEvent, ReactNode, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, ErrorBox, Field, Input } from '../components/ui';
import { IconEye, IconEyeOff, IconLock, IconUser } from '../components/icons';
import logo from '../assets/nex-logo.png';

// ---- shared auth shell ------------------------------------------------------

export function AuthShell({ title, subtitle, children, footer }: {
  title: string; subtitle: string; children: ReactNode; footer: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="relative flex h-full">
      {/* Brand panel — desktop only */}
      <div className="auth-side relative hidden flex-1 flex-col justify-between overflow-hidden p-12 lg:flex xl:p-16">
        <div className="auth-orb -left-20 top-[-10%] h-96 w-96 bg-[var(--color-accent)] opacity-[0.14]" />
        <div className="auth-orb bottom-[-15%] right-[-5%] h-[28rem] w-[28rem] bg-[var(--color-purple)] opacity-[0.12]" />
        <div className="auth-orb left-[35%] top-[45%] h-72 w-72 bg-[var(--color-cyan)] opacity-[0.07]" />
        <div className="auth-grid pointer-events-none absolute inset-0" />

        <div className="relative flex items-center gap-3">
          <img src={logo} alt="NexMCPanel" className="h-10 w-10 rounded-xl object-contain" />
          <span className="text-sm font-bold tracking-[0.14em]">NexMCPanel</span>
        </div>

        <div className="relative max-w-md">
          <h1 className="text-4xl font-bold leading-[1.15] tracking-tight xl:text-[2.75rem]">
            {t('brand.tagline')}
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed text-[var(--color-muted)]">
            {t('auth.sidePitch', { defaultValue: 'Self-hosted game server management with automatic updates, backups and a real-time console — all from your browser.' })}
          </p>
          <div className="mt-8 flex flex-wrap gap-2">
            {[t('auth.badgeSelfHosted', { defaultValue: 'Self-hosted' }), t('auth.badgeAutoUpdate', { defaultValue: 'Auto-updates' }), t('auth.badgeRealtime', { defaultValue: 'Real-time console' })].map((b) => (
              <span key={b} className="rounded-full border border-[var(--color-border)] bg-[var(--color-panel)]/70 px-3 py-1 text-[11.5px] font-medium text-[var(--color-muted)] backdrop-blur">
                {b}
              </span>
            ))}
          </div>
        </div>

        <p className="relative text-xs text-[var(--color-faint)]">nexmcpanel.xyz</p>
      </div>

      {/* Form side */}
      <div className="auth-form-side relative flex flex-1 items-center justify-center overflow-hidden p-6">
        <div className="auth-orb right-[10%] top-[15%] h-72 w-72 bg-[var(--color-accent)] opacity-[0.12]" />
        <div className="auth-orb bottom-[5%] left-[5%] h-80 w-80 bg-[var(--color-purple)] opacity-[0.1]" />
        <div className="auth-orb left-1/2 top-1/2 h-64 w-[500px] -translate-x-1/2 -translate-y-1/2 bg-[var(--color-accent)] opacity-[0.05]" />

        <div className="fade-in relative w-full max-w-[400px]">
          <div className="mb-8 flex flex-col items-center gap-3.5 lg:hidden">
            <img src={logo} alt="NexMCPanel" className="h-14 w-14 rounded-2xl object-contain drop-shadow-[0_8px_24px_rgba(91,140,255,0.35)]" />
            <div className="text-center">
              <div className="text-xl font-bold tracking-[0.14em]">NexMCPanel</div>
              <div className="mt-1 text-xs font-medium uppercase tracking-[0.14em] text-[var(--color-faint)]">{t('brand.tagline')}</div>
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
    </div>
  );
}

// ---- icon input --------------------------------------------------------------

export function AuthInput({ icon, type = 'text', ...props }: {
  icon: ReactNode; type?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const { t } = useTranslation();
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
          aria-label={show ? t('auth.hidePassword') : t('auth.showPassword')}>
          {show ? <IconEyeOff width={16} height={16} /> : <IconEye width={16} height={16} />}
        </button>
      )}
    </div>
  );
}

// ---- pages -------------------------------------------------------------------

export function Login() {
  const { t } = useTranslation();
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
      setError(err instanceof Error ? err.message : t('auth.loginFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={t('auth.welcomeBack')}
      subtitle={t('auth.loginSubtitle')}
      footer={t('auth.managedByAdmin')}
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('auth.username')}>
          <AuthInput icon={<IconUser width={16} height={16} />} placeholder={t('auth.usernamePlaceholder')}
            value={login} onChange={(e) => setLogin(e.target.value)} required autoFocus autoComplete="username" />
        </Field>
        <Field label={t('auth.password')}>
          <AuthInput icon={<IconLock width={16} height={16} />} type="password" placeholder="••••••••"
            value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        </Field>
        <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5 text-[15px]">
          {busy ? t('auth.signingIn') : t('auth.signIn')}
        </Button>
      </form>
    </AuthShell>
  );
}
