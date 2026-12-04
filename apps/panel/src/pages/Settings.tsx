import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, ErrorBox, Input, PageHeader } from '../components/ui';

interface Token {
  id: string; name: string; scopes: string[]; created_at: string;
  last_used_at?: string; revoked_at?: string;
}

export default function Settings() {
  const { me, refresh } = useAuth();
  const [displayName, setDisplayName] = useState(me?.display_name ?? '');
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [tokens, setTokens] = useState<Token[]>([]);
  const [newTokenName, setNewTokenName] = useState('');
  const [newToken, setNewToken] = useState('');

  const loadTokens = () => {
    api.get<{ data: Token[] }>('/api/v1/tokens').then((r) => setTokens(r.data)).catch(() => {});
  };
  useEffect(loadTokens, []);

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const body: Record<string, string> = { display_name: displayName };
      if (newPw) {
        body.current_password = currentPw;
        body.new_password = newPw;
      }
      await api.patch('/api/v1/me', body);
      setMsg('Saved');
      setCurrentPw(''); setNewPw('');
      refresh();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Save failed');
    }
  };

  const createToken = async () => {
    if (!newTokenName.trim()) return;
    try {
      const r = await api.post<{ data: { token: string } }>('/api/v1/tokens', { name: newTokenName, scopes: ['*'] });
      setNewToken(r.data.token);
      setNewTokenName('');
      loadTokens();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    }
  };

  const revokeToken = async (id: string) => {
    try {
      await api.del(`/api/v1/tokens/${id}`);
      loadTokens();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Revoke failed');
    }
  };

  return (
    <div>
      <PageHeader title="Settings" subtitle="Account and API tokens" />
      <div className="grid max-w-3xl gap-4">
        <Card className="p-6">
          <h3 className="mb-4 text-sm font-medium">Profile</h3>
          {err && <div className="mb-3"><ErrorBox message={err} /></div>}
          {msg && <div className="mb-3 text-sm text-[var(--color-ok)]">{msg}</div>}
          <form onSubmit={saveProfile} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--color-muted)]">Display name</label>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--color-muted)]">Current password (required to change password)</label>
              <Input type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--color-muted)]">New password (leave blank to keep)</label>
              <Input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} minLength={newPw ? 8 : undefined} />
            </div>
            <Button type="submit" variant="primary">Save</Button>
          </form>
        </Card>

        <Card className="p-6">
          <h3 className="mb-4 text-sm font-medium">API tokens</h3>
          {newToken && (
            <div className="mb-4 rounded-md border border-[var(--color-ok)] bg-[#3fb95011] p-3">
              <div className="mb-1 text-xs text-[var(--color-ok)]">Token created — copy it now, it won't be shown again:</div>
              <code className="block break-all font-mono text-xs">{newToken}</code>
            </div>
          )}
          <div className="mb-4 flex gap-2">
            <Input placeholder="Token name" value={newTokenName} onChange={(e) => setNewTokenName(e.target.value)} />
            <Button variant="primary" onClick={createToken}>Create</Button>
          </div>
          {tokens.length === 0 ? (
            <p className="text-sm text-[var(--color-muted)]">No tokens yet.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {tokens.map((t) => (
                  <tr key={t.id} className="border-b border-[var(--color-border)]/50">
                    <td className="py-2">{t.name}</td>
                    <td className="py-2 text-xs text-[var(--color-muted)]">
                      {t.revoked_at ? 'revoked' : t.last_used_at ? `used ${new Date(t.last_used_at).toLocaleDateString()}` : 'never used'}
                    </td>
                    <td className="py-2 text-right">
                      {!t.revoked_at && <Button variant="ghost" onClick={() => revokeToken(t.id)}>Revoke</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}
