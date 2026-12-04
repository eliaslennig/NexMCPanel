import { ReactNode } from 'react';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] ${className}`}>
      {children}
    </div>
  );
}

export function Button({
  children, onClick, variant = 'default', disabled, type = 'button', className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
}) {
  const styles: Record<string, string> = {
    default: 'bg-[var(--color-panel2)] border border-[var(--color-border)] text-[var(--color-text)] hover:bg-[#232b3a]',
    primary: 'bg-[var(--color-accent)] border border-[var(--color-accent)] text-white hover:bg-[#3d76e0]',
    danger: 'bg-transparent border border-[var(--color-danger)] text-[var(--color-danger)] hover:bg-[#e5534b22]',
    ghost: 'bg-transparent text-[var(--color-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-panel2)]',
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${styles[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'ok' | 'warn' | 'danger' | 'accent' | 'info' }) {
  const tones: Record<string, string> = {
    muted: 'bg-[var(--color-panel2)] text-[var(--color-muted)]',
    ok: 'bg-[#3fb95022] text-[var(--color-ok)]',
    warn: 'bg-[#d2992222] text-[var(--color-warn)]',
    danger: 'bg-[#e5534b22] text-[var(--color-danger)]',
    accent: 'bg-[#4f8cff22] text-[var(--color-accent)]',
    info: 'bg-[#58a6ff22] text-[#58a6ff]',
  };
  return <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-1.5 text-sm text-[var(--color-text)] placeholder-[var(--color-muted)] focus:border-[var(--color-accent)] focus:outline-none ${props.className ?? ''}`}
    />
  );
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-1.5 text-sm text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none ${props.className ?? ''}`}
    />
  );
}

export function Spinner() {
  return <div className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-accent)]" />;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 text-[var(--color-muted)]">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="rounded-md border border-[var(--color-danger)] bg-[#e5534b11] px-3 py-2 text-sm text-[var(--color-danger)]">
      {message}
    </div>
  );
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 py-12 text-center">
      <div className="text-[var(--color-muted)]">{title}</div>
      {hint && <div className="text-sm text-[var(--color-muted)]/70">{hint}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-[var(--color-muted)]">{subtitle}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}

export function statusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' | 'info' {
  switch (status) {
    case 'running': return 'ok';
    case 'starting': case 'installing': case 'stopping': return 'info';
    case 'stopped': return 'muted';
    case 'crashed': case 'error': return 'danger';
    default: return 'muted';
  }
}
