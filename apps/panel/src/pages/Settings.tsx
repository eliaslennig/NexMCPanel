import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Avatar, Badge, Button, Card, ConfirmDialog, CopyButton, ErrorBox, Field, Input, PageHeader, SuccessBox, Tabs } from '../components/ui';
import { IconKey, IconShield, IconUsers, IconX } from '../components/icons';
import { useToast } from '../components/Toast';

interface Token {
  id: string; name: string; scopes: string[]; created_at: string;
  last_used_at?: string; revoked_at?: string;
}

export default function Settings() {
  const { me, refresh } = useAuth();
  const [tab, setTab] = useState('profile');
  return (
    <div className="fade-in">
      <PageHeader title="Settings" subtitle="Account, security and API access" />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'profile', label: 'Profile', icon: <IconUsers width={14} height={14} /> },
          { id: 'tokens', label: 'API tokens', icon: <IconKey width={14} height={14} /> },
        ]}
      />
      {tab === 'profile' ? <ProfileTab onSaved={refresh} /> : <TokensTab />}
      <div className="mt-6 flex items-center gap-3 text-xs text-[var(--color-faint)]">
        <IconShield width={14} height={14} /> Signed in as {me?.username} · member since {me ? new Date(me.created_at).toLocaleDateString() : '·'}
      </div>
    </div>
  );
}

function ProfileTab({ onSaved }: { onSaved: () => void }) {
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
      setMsg({ ok: true, text: 'Profile saved' });
      toast.success('Profile saved');
      setCurrentPw(''); setNewPw('');
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Save failed' });
      toast.error(err instanceof Error ? err.message : 'Save failed');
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
          <div className="mt-0.5 text-xs text-[var(--color-faint)]">@{me?.username} · {me?.is_admin ? 'admin' : 'user'}</div>
        </div>
      </Card>
      <Card className="p-5">
        <h3 className="mb-4 text-sm font-semibold">Profile & password</h3>
        <form onSubmit={save} className="space-y-3.5">
          <Field label="Display name">
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </Field>
          <Field label="Current password" hint="Required only when changing your password">
            <Input type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="New password" hint="Leave blank to keep current password">
            <Input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} minLength={newPw ? 8 : undefined} autoComplete="new-password" />
          </Field>
          <div className="flex items-center gap-3 pt-1">
            <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
            {msg && (msg.ok ? <SuccessBox message={msg.text} /> : <ErrorBox message={msg.text} />)}
          </div>
        </form>
      </Card>
    </div>
  );
}

function TokensTab() {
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
      toast.success('API token created');
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to create token');
    }
  };

  const revoke = async () => {
    if (!delToken) return;
    try {
      await api.del(`/api/v1/tokens/${delToken.id}`);
      toast.success('Token revoked');
      setDelToken(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Revoke failed');
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">Create API token</h3>
        <p className="mb-4 text-xs text-[var(--color-faint)]">Tokens authenticate API requests outside the panel (scripts, bots, integrations).</p>
        {newToken && (
          <div className="mb-4 rounded-lg border border-[var(--color-ok)]/40 bg-[rgba(63,185,80,0.08)] p-3.5">
            <div className="mb-1.5 text-xs font-semibold text-[var(--color-ok)]">Token created, copy it now, it won't be shown again:</div>
            <div className="mono flex items-center gap-2 break-all rounded-md bg-black/30 px-2.5 py-2 text-xs text-[var(--color-ok)]">
              {newToken}
              <CopyButton text={newToken} />
            </div>
          </div>
        )}
        <div className="flex gap-2">
          <Input placeholder="Token name (e.g. deploy-bot)" value={newTokenName} onChange={(e) => setNewTokenName(e.target.value)} />
          <Button variant="primary" onClick={create}>Create</Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-[var(--color-border-soft)] px-5 py-3.5">
          <h3 className="text-sm font-semibold">Active tokens</h3>
        </div>
        {error && <div className="px-5 pt-3"><ErrorBox message={error} /></div>}
        {!tokens ? <div className="p-5"><span className="text-sm text-[var(--color-muted)]">Loading…</span></div> : tokens.length === 0 ? (
          <div className="p-6 text-center text-sm text-[var(--color-faint)]">No tokens yet</div>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id} className="border-b border-[var(--color-border-soft)]/60 hover:bg-[var(--color-panel2)]/50">
                  <td className="td">
                    <div className="font-medium">{t.name}</div>
                    <div className="text-xs text-[var(--color-faint)]">
                      {t.revoked_at ? 'revoked' : t.last_used_at ? `last used ${new Date(t.last_used_at).toLocaleString()}` : 'never used'}
                    </div>
                  </td>
                  <td className="td">
                    <Badge tone={t.revoked_at ? 'danger' : 'ok'}>{t.revoked_at ? 'revoked' : 'active'}</Badge>
                  </td>
                  <td className="td text-right">
                    {!t.revoked_at && (
                      <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" onClick={() => setDelToken(t)}>
                        <IconX width={13} height={13} /> Revoke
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
        title={`Revoke token "${delToken?.name ?? ''}"?`}
        confirmText="Revoke token"
      >
        Applications using this token will immediately lose access.
      </ConfirmDialog>
    </div>
  );
}
