import { FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n, { LANGUAGES, RTL_LANGUAGES } from '../i18n';
import { api } from '../api/client';
import { LANG_PREF_KEY, useAuth } from '../auth/AuthContext';
import { Avatar, Badge, Button, Card, ConfirmDialog, CopyButton, ErrorBox, Field, Input, PageHeader, Select, SuccessBox, Tabs } from '../components/ui';
import { IconCheck, IconKey, IconLanguages, IconRefresh, IconShield, IconUsers, IconX } from '../components/icons';
import { useToast } from '../components/Toast';
import { fmtDateTime, fmtDate } from '../lib/dates';

interface Token {
  id: string; name: string; scopes: string[]; created_at: string;
  last_used_at?: string; revoked_at?: string;
}

export default function Settings() {
  const { t } = useTranslation();
  const { me, refresh } = useAuth();
  const [tab, setTab] = useState('profile');
  return (
    <div className="fade-in">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'profile', label: t('settings.profile'), icon: <IconUsers width={14} height={14} /> },
          { id: 'tokens', label: t('settings.apiTokens'), icon: <IconKey width={14} height={14} /> },
          ...(me?.is_admin ? [{ id: 'updates', label: t('settings.updates'), icon: <IconRefresh width={14} height={14} /> }] : []),
        ]}
      />
      {tab === 'profile' ? <ProfileTab onSaved={refresh} /> : tab === 'updates' ? <UpdatesTab /> : <TokensTab />}
      <div className="mt-6 flex items-center gap-3 text-xs text-[var(--color-faint)]">
        <IconShield width={14} height={14} /> {t('settings.signedInAs', { username: me?.username ?? '', date: me ? fmtDate(me.created_at) : '·' })}
      </div>
    </div>
  );
}

function ProfileTab({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const toast = useToast();
  const [displayName, setDisplayName] = useState(me?.display_name ?? '');
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const body: Record<string, string> = { display_name: displayName };
      if (newPw) {
        body.current_password = currentPw;
        body.new_password = newPw;
      }
      await api.patch('/api/v1/me', body);
      setMsg({ ok: true, text: t('settings.profileSaved') });
      toast.success(t('settings.profileSaved'));
      setCurrentPw(''); setNewPw('');
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : t('common.saveFailed') });
      toast.error(err instanceof Error ? err.message : t('common.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid max-w-2xl gap-4">
      <Card className="flex items-center gap-4 p-5">
        <Avatar name={displayName || me?.username || '?'} />
        <div className="min-w-0">
          <div className="font-semibold">{me?.display_name || me?.username}</div>
          <div className="mt-0.5 text-xs text-[var(--color-faint)]">@{me?.username} · {me?.is_admin ? t('settings.roleAdmin') : t('settings.roleUser')}</div>
        </div>
      </Card>
      <Card className="p-5">
        <h3 className="mb-4 text-sm font-semibold">{t('settings.profilePassword')}</h3>
        <form onSubmit={save} className="space-y-3.5">
          <Field label={t('auth.displayName')}>
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </Field>
          <Field label={t('settings.currentPassword')} hint={t('settings.currentPasswordHint')}>
            <Input type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label={t('settings.newPassword')} hint={t('settings.newPasswordHint')}>
            <Input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} minLength={newPw ? 8 : undefined} autoComplete="new-password" />
          </Field>
          <div className="flex items-center gap-3 pt-1">
            <Button type="submit" variant="primary" disabled={busy}>{busy ? t('common.saving') : t('common.saveChanges')}</Button>
            {msg && (msg.ok ? <SuccessBox message={msg.text} /> : <ErrorBox message={msg.text} />)}
          </div>
        </form>
      </Card>
      <LanguageCard />
    </div>
  );
}

function LanguageCard() {
  const { t } = useTranslation();
  const [lang, setLang] = useState(i18n.language);
  const change = (code: string) => {
    void i18n.changeLanguage(code);
    localStorage.setItem('nex-lang', code);
    localStorage.setItem(LANG_PREF_KEY, code);
    void api.patch('/api/v1/me', { language: code }).catch(() => {});
    setLang(code);
  };
  return (
    <Card className="p-5">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold"><IconLanguages width={15} height={15} /> {t('settings.language')}</h3>
      <p className="mb-3 text-xs text-[var(--color-faint)]">{t('settings.languageHint')}</p>
      <div className="max-w-xs">
        <Select value={lang} onChange={(e) => change(e.target.value)}>
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code} dir={RTL_LANGUAGES.has(l.code) ? 'rtl' : 'ltr'}>
              {l.label}
            </option>
          ))}
        </Select>
      </div>
    </Card>
  );
}

function TokensTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [newTokenName, setNewTokenName] = useState('');
  const [newToken, setNewToken] = useState('');
  const [error, setError] = useState('');
  const [delToken, setDelToken] = useState<Token | null>(null);

  const load = () => {
    api.get<{ data: Token[] }>('/api/v1/tokens').then((r) => setTokens(r.data)).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const create = async () => {
    if (!newTokenName.trim()) return;
    try {
      const r = await api.post<{ data: { token: string } }>('/api/v1/tokens', { name: newTokenName, scopes: ['*'] });
      setNewToken(r.data.token);
      setNewTokenName('');
      toast.success(t('settings.tokenCreated'));
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('settings.tokenCreateFailed'));
    }
  };

  const revoke = async () => {
    if (!delToken) return;
    try {
      await api.del(`/api/v1/tokens/${delToken.id}`);
      toast.success(t('settings.tokenRevoked'));
      setDelToken(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('settings.revokeFailed'));
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">{t('settings.createToken')}</h3>
        <p className="mb-4 text-xs text-[var(--color-faint)]">{t('settings.tokenHint')}</p>
        {newToken && (
          <div className="mb-4 rounded-lg border border-[var(--color-ok)]/40 bg-[rgba(63,185,80,0.08)] p-3.5">
            <div className="mb-1.5 text-xs font-semibold text-[var(--color-ok)]">{t('settings.tokenOnce')}</div>
            <div className="mono flex items-center gap-2 break-all rounded-md bg-black/30 px-2.5 py-2 text-xs text-[var(--color-ok)]">
              {newToken}
              <CopyButton text={newToken} />
            </div>
          </div>
        )}
        <div className="flex gap-2">
          <Input placeholder={t('settings.tokenNamePlaceholder')} value={newTokenName} onChange={(e) => setNewTokenName(e.target.value)} />
          <Button variant="primary" onClick={create}>{t('common.create')}</Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-[var(--color-border-soft)] px-5 py-3.5">
          <h3 className="text-sm font-semibold">{t('settings.activeTokens')}</h3>
        </div>
        {error && <div className="px-5 pt-3"><ErrorBox message={error} /></div>}
        {!tokens ? <div className="p-5"><span className="text-sm text-[var(--color-muted)]">{t('common.loading')}</span></div> : tokens.length === 0 ? (
          <div className="p-6 text-center text-sm text-[var(--color-faint)]">{t('settings.noTokens')}</div>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {tokens.map((tok) => (
                <tr key={tok.id} className="border-b border-[var(--color-border-soft)]/60 hover:bg-[var(--color-panel2)]/50">
                  <td className="td">
                    <div className="font-medium">{tok.name}</div>
                    <div className="text-xs text-[var(--color-faint)]">
                      {tok.revoked_at ? t('settings.tokenRevokedState') : tok.last_used_at ? t('settings.tokenLastUsed', { date: fmtDateTime(tok.last_used_at) }) : t('settings.tokenNeverUsed')}
                    </div>
                  </td>
                  <td className="td">
                    <Badge tone={tok.revoked_at ? 'danger' : 'ok'}>{tok.revoked_at ? t('settings.tokenRevokedState') : t('common.active')}</Badge>
                  </td>
                  <td className="td text-right">
                    {!tok.revoked_at && (
                      <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" onClick={() => setDelToken(tok)}>
                        <IconX width={13} height={13} />{t('settings.revoke')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <ConfirmDialog
        open={!!delToken}
        onClose={() => setDelToken(null)}
        onConfirm={revoke}
        title={t('settings.revokeTitle', { name: delToken?.name ?? '' })}
        confirmText={t('settings.revokeToken')}
      >
        {t('settings.revokeBody')}
      </ConfirmDialog>
    </div>
  );
}

// ---- System updates ----------------------------------------------------------

interface UpdateComponent {
  available: boolean;
  size?: number;
  sha256?: string;
  backup_available?: boolean;
}
interface UpdatesStatus {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  released_at?: string;
  notes?: string;
  error?: string;
  components?: Record<string, UpdateComponent>;
}

const COMPONENT_LABELS: Record<string, string> = {
  'nex-api': 'API',
  'nex-agent': 'Node Agent (this host)',
  panel: 'Panel UI',
};

function UpdatesTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const [status, setStatus] = useState<UpdatesStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = () => {
    api.get<{ data: UpdatesStatus }>('/api/v1/updates')
      .then((r) => setStatus(r.data))
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const act = async (kind: 'apply' | 'rollback', component: string) => {
    setBusy(`${kind}:${component}`);
    try {
      const r = await api.post<{ data: { result: string } }>(
        `/api/v1/updates/${kind}/${component}`, {});
      toast.success(r.data.result || t('updates.done'));
      // nex-api restarts itself; give it a moment before re-polling.
      setTimeout(load, kind === 'apply' && component === 'nex-api' ? 6000 : 1500);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.actionFailed'));
    } finally {
      setBusy('');
    }
  };

  if (error) return <Card className="max-w-2xl p-5"><ErrorBox message={error} /></Card>;
  if (!status) return <Card className="max-w-2xl p-5"><span className="text-sm text-[var(--color-muted)]">{t('common.loading')}</span></Card>;

  const components = Object.entries(status.components ?? {});
  return (
    <div className="max-w-2xl space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs uppercase tracking-wide text-[var(--color-faint)]">{t('updates.installed')}</div>
            <div className="mono mt-0.5 text-lg font-semibold">v{status.current_version}</div>
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-wide text-[var(--color-faint)]">{t('updates.latest')}</div>
            <div className="mono mt-0.5 text-lg font-semibold">
              {status.latest_version ? `v${status.latest_version}` : '·'}
            </div>
          </div>
          <Badge tone={status.update_available ? 'warn' : 'ok'}>
            {status.update_available ? t('updates.available') : t('updates.upToDate')}
          </Badge>
        </div>
        {status.notes && <p className="mt-3 border-t border-[var(--color-border-soft)] pt-3 text-xs text-[var(--color-muted)]">{status.notes}</p>}
        {status.error && <p className="mt-3 text-xs text-[var(--color-warn)]">{status.error}</p>}
      </Card>

      {components.length > 0 && (
        <Card className="overflow-hidden">
          <div className="border-b border-[var(--color-border-soft)] px-5 py-3.5">
            <h3 className="text-sm font-semibold">{t('updates.components')}</h3>
          </div>
          <table className="w-full text-sm">
            <tbody>
              {components.map(([id, c]) => (
                <tr key={id} className="border-b border-[var(--color-border-soft)]/60 last:border-0">
                  <td className="td">
                    <div className="font-medium">{COMPONENT_LABELS[id] ?? id}</div>
                    <div className="mono text-xs text-[var(--color-faint)]">
                      {c.available && c.size ? `${(c.size / 1048576).toFixed(1)} MB` : t('updates.notInRelease')}
                    </div>
                  </td>
                  <td className="td text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {c.backup_available && (
                        <Button variant="ghost" className="btn-sm"
                          disabled={!!busy}
                          onClick={() => act('rollback', id)}>
                          {busy === `rollback:${id}` ? t('common.loading') : t('updates.rollback')}
                        </Button>
                      )}
                      <Button variant="primary" className="btn-sm"
                        disabled={!c.available || !!busy}
                        onClick={() => act('apply', id)}>
                        {busy === `apply:${id}` ? t('updates.working') : t('updates.update')}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <p className="text-xs text-[var(--color-faint)]">{t('updates.hint')}</p>
    </div>
  );
}
