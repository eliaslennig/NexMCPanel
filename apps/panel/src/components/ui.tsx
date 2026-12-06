import { ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconChevronLeft, IconCopy, IconTrash, IconX } from './icons';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`card ${className}`}>{children}</div>;
}

export function Button({
  children, onClick, variant = 'default', disabled, type = 'button', className = '', title, form,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'default' | 'primary' | 'danger' | 'ghost' | 'success';
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
  title?: string;
  form?: string;
}) {
  const v = variant === 'success' ? 'btn-success' : variant === 'primary' ? 'btn-primary' : variant === 'danger' ? 'btn-danger' : variant === 'ghost' ? 'btn-ghost' : 'btn-default';
  return (
    <button type={type} onClick={onClick} disabled={disabled} title={title} form={form}
      className={`btn ${v} ${className}`}>
      {children}
    </button>
  );
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'ok' | 'warn' | 'danger' | 'accent' | 'info' | 'purple' }) {
  const tones: Record<string, string> = {
    muted: 'badge-muted', ok: 'badge-ok', warn: 'badge-warn', danger: 'badge-danger',
    accent: 'badge-accent', info: 'badge-info', purple: 'badge-purple',
  };
  const live = ['running', 'online', 'ready'].includes(String(children).toLowerCase());
  return (
    <span className={`badge ${tones[tone]}`}>
      {live && <span className="dot pulse-dot" />}
      {children}
    </span>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`input ${props.className ?? ''}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`input ${props.className ?? ''}`} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`input mono ${props.className ?? ''}`} />;
}

export function CheckBox({ checked, indeterminate = false, onChange, disabled, className = '', title, small }: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  title?: string;
  small?: boolean;
}) {
  const active = checked || indeterminate;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      disabled={disabled}
      title={title}
      onClick={(e) => { e.stopPropagation(); if (!disabled) onChange(!checked); }}
      className={`check-box ${small ? 'check-box-sm' : ''} ${active ? 'checked' : ''} ${className}`}
    >
      {indeterminate
        ? <span className="check-dash" />
        : checked && <IconCheck width={small ? 9 : 10} height={small ? 9 : 10} strokeWidth={3.5} />}
    </button>
  );
}

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="animate-spin">
      <circle cx="12" cy="12" r="9" stroke="var(--color-border)" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="var(--color-accent)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Loading({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3 py-10 text-sm text-[var(--color-muted)]">
      <Spinner /> {label ?? t('common.loading')}
    </div>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-[var(--color-danger)]/40 bg-[rgba(239,91,82,0.08)] px-3.5 py-2.5 text-sm text-[var(--color-danger)]">
      {message}
    </div>
  );
}

export function SuccessBox({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-[var(--color-ok)]/40 bg-[rgba(63,185,80,0.08)] px-3.5 py-2.5 text-sm text-[var(--color-ok)]">
      {message}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="fade-in flex flex-col items-center justify-center gap-2 py-14 text-center">
      <div className="text-sm font-medium text-[var(--color-muted)]">{title}</div>
      {hint && <div className="max-w-sm text-xs text-[var(--color-faint)]">{hint}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Modal({ open, onClose, onBack, title, subtitle, icon, children, footer, wide }: {
  open: boolean;
  onClose: () => void;
  onBack?: () => void;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  // Render through a portal so ancestor transforms (e.g. .fade-in) cannot
  // turn `fixed` positioning into relative positioning.
  return createPortal(
    <div className="modal-backdrop fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-4" onClick={onClose}>
      <div
        className={`modal-panel card flex max-h-[88vh] w-full flex-col overflow-hidden ${wide ? 'max-w-2xl' : 'max-w-md'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-[var(--color-border-soft)] px-5 pb-4 pt-5">
          {onBack && (
            <button onClick={onBack} title={t('common.back')}
              className="mt-0.5 rounded-lg p-1.5 text-[var(--color-muted)] transition-colors hover:bg-[var(--color-panel2)] hover:text-[var(--color-text)]">
              <IconChevronLeft width={17} height={17} />
            </button>
          )}
          {icon && (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[rgba(91,140,255,0.12)] text-[var(--color-accent-bright)]">
              {icon}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold leading-tight">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[13px] text-[var(--color-muted)]">{subtitle}</p>}
          </div>
          <button onClick={onClose} title={t('common.close')}
            className="rounded-lg p-1.5 text-[var(--color-muted)] transition-colors hover:bg-[var(--color-panel2)] hover:text-[var(--color-text)]">
            <IconX width={16} height={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-[var(--color-border-soft)] px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// Standard destructive/confirm dialog built on Modal. Replaces window.confirm.
export function ConfirmDialog({ open, onClose, onConfirm, title, children, confirmText, busy, danger = true }: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  children?: ReactNode;
  confirmText?: string;
  busy?: boolean;
  danger?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      open={open} onClose={onClose} title={title}
      subtitle={danger ? t('common.cannotBeUndone') : undefined}
      icon={<IconTrash width={17} height={17} />}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
            {busy ? t('common.working') : (confirmText ?? t('common.confirm'))}
          </Button>
        </>
      }
    >
      <div className="text-sm text-[var(--color-muted)]">{children}</div>
    </Modal>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); } catch { /* clipboard may be unavailable */ }
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <IconCheck width={13} height={13} className="text-[var(--color-ok)]" /> : <IconCopy width={13} height={13} />}
      {label ?? (copied ? t('common.copied') : t('common.copy'))}
    </button>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-panel3)]">
      <div
        className="h-full rounded-full bg-gradient-to-r from-[var(--color-accent)] to-[var(--color-accent-bright)] transition-all duration-500"
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
  return (
    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--color-accent)] to-[var(--color-purple)] text-xs font-bold text-white">
      {initials}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <div className="mt-1 text-xs text-[var(--color-faint)]">{hint}</div>}
    </div>
  );
}

export function statusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' | 'info' | 'purple' {
  switch (status) {
    case 'running': case 'online': case 'ready': return 'ok';
    case 'starting': case 'installing': case 'stopping': case 'creating': case 'restoring': return 'info';
    case 'stopped': case 'offline': return 'muted';
    case 'crashed': case 'error': case 'failed': return 'danger';
    default: return 'muted';
  }
}

// Sparkline renders a tiny SVG area chart from numeric samples.
export function Sparkline({ values, color = 'var(--color-accent)', height = 36, fill = true }: {
  values: number[]; color?: string; height?: number; fill?: boolean;
}) {
  if (values.length < 2) return <div style={{ height }} className="w-full" />;
  const w = 120;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w;
    const y = height - ((v - min) / range) * (height - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `0,${height} ${pts.join(' ')} ${w},${height}`;
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="h-full w-full" style={{ height }}>
      {fill && <polygon points={area} fill={color} opacity={0.12} />}
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Tabs({ tabs, active, onChange }: {
  tabs: { id: string; label: string; icon?: ReactNode }[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="mb-5 flex gap-1 overflow-x-auto border-b border-[var(--color-border-soft)]">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-2 text-[0.83rem] font-medium transition-colors ${
            active === t.id
              ? 'border-[var(--color-accent)] text-[var(--color-text)]'
              : 'border-transparent text-[var(--color-muted)] hover:text-[var(--color-text)]'
          }`}
        >
          {t.icon}
          {t.label}
        </button>
      ))}
    </div>
  );
}
