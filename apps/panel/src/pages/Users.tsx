import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Avatar, Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Select } from '../components/ui';
import { IconPlus, IconUsers, IconX } from '../components/icons';
import { useToast } from '../components/Toast';

interface Org { id: string; name: string; slug: string; role: string; }
interface Member { user_id: string; username: string; role: string; }

const ROLE_TONE: Record<string, 'accent' | 'info' | 'muted'> = { owner: 'accent', admin: 'info', member: 'muted', viewer: 'muted' };

export default function Users() {
  const { me } = useAuth();
  const toast = useToast();
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState('');
  const [newUser, setNewUser] = useState('');
  const [newRole, setNewRole] = useState('member');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ data: Org[] }>('/api/v1/organizations')
      .then((r) => {
        setOrgs(r.data);
        if (r.data.length) setSelected(r.data[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);

  const loadMembers = (orgId: string) => {
    setMembers(null);
    api.get<{ members: Member[] }>(`/api/v1/organizations/${orgId}`)
      .then((r) => setMembers(r.members))
      .catch((e) => setError(e.message));
  };

  useEffect(() => { if (selected) loadMembers(selected); }, [selected]);

  const addMember = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/v1/organizations/${selected}/members`, { username: newUser, role: newRole });
      toast.success(`Added ${newUser} as ${newRole}`);
      setNewUser('');
      loadMembers(selected);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add member');
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (userId: string) => {
    if (!window.confirm('Remove this member from the organization?')) return;
    try {
      await api.del(`/api/v1/organizations/${selected}/members/${userId}`);
      toast.success('Member removed');
      loadMembers(selected);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Remove failed');
    }
  };

  const currentOrg = orgs?.find((o) => o.id === selected);
  const canAdmin = currentOrg && ['owner', 'admin'].includes(currentOrg.role);

  return (
    <div className="fade-in">
      <PageHeader title="Users & Organizations" subtitle="Manage organization membership and roles" />
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}

      {!orgs ? <Loading /> : orgs.length === 0 ? (
        <Card><Empty title="No organizations" hint="Organizations are created automatically on registration" /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
          {/* Org list */}
          <div className="space-y-2">
            {orgs.map((o) => (
              <button key={o.id} onClick={() => setSelected(o.id)}
                className={`card card-hover flex w-full items-center gap-3 p-3.5 text-left ${selected === o.id ? 'border-[var(--color-accent)]/60' : ''}`}>
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--color-accent)]/30 to-[var(--color-purple)]/20 text-[var(--color-accent-bright)]">
                  <IconUsers width={16} height={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{o.name}</div>
                  <div className="truncate text-xs text-[var(--color-faint)]">/{o.slug}</div>
                </div>
                <Badge tone={ROLE_TONE[o.role] ?? 'muted'}>{o.role}</Badge>
              </button>
            ))}
          </div>

          {/* Members */}
          <Card className="overflow-hidden">
            <div className="border-b border-[var(--color-border-soft)] px-5 py-3.5">
              <h3 className="text-sm font-semibold">{currentOrg?.name} — members</h3>
            </div>
            {!members ? <Loading /> : members.length === 0 ? <Empty title="No members" /> : (
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="th">User</th><th className="th">Role</th><th className="th"></th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.user_id} className="hover:bg-[var(--color-panel2)]/50">
                      <td className="td">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={m.username} />
                          <span className="font-medium">{m.username}</span>
                          {m.user_id === me?.id && <span className="text-xs text-[var(--color-faint)]">(you)</span>}
                        </div>
                      </td>
                      <td className="td"><Badge tone={ROLE_TONE[m.role] ?? 'muted'}>{m.role}</Badge></td>
                      <td className="td text-right">
                        {canAdmin && m.role !== 'owner' && m.user_id !== me?.id && (
                          <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" onClick={() => removeMember(m.user_id)}>
                            <IconX width={13} height={13} /> Remove
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {canAdmin && (
              <form onSubmit={addMember} className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border-soft)] bg-[var(--color-panel2)]/30 px-5 py-3.5">
                <Input placeholder="Username to add" value={newUser} onChange={(e) => setNewUser(e.target.value)} required className="w-56" />
                <Select value={newRole} onChange={(e) => setNewRole(e.target.value)} className="w-32">
                  <option value="member">member</option>
                  <option value="admin">admin</option>
                  <option value="viewer">viewer</option>
                </Select>
                <Button type="submit" variant="primary" className="btn-sm" disabled={busy}>
                  <IconPlus width={13} height={13} /> Add member
                </Button>
              </form>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
