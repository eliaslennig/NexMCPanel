import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, Select } from '../components/ui';

interface Org { id: string; name: string; slug: string; role: string; }
interface Member { user_id: string; username: string; role: string; }

export default function Users() {
  const { me } = useAuth();
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [members, setMembers] = useState<Member[]>([]);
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
      setNewUser('');
      loadMembers(selected);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add member');
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (userId: string) => {
    if (!window.confirm('Remove this member?')) return;
    try {
      await api.del(`/api/v1/organizations/${selected}/members/${userId}`);
      loadMembers(selected);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Remove failed');
    }
  };

  const canAdmin = orgs.find((o) => o.id === selected)?.role && ['owner', 'admin'].includes(orgs.find((o) => o.id === selected)!.role);

  return (
    <div>
      <PageHeader title="Users & Organizations" subtitle="Manage organization membership" />
      {error && <ErrorBox message={error} />}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4">
          <h3 className="mb-3 text-sm font-medium text-[var(--color-muted)]">Organizations</h3>
          {orgs.length === 0 ? <Empty title="No organizations" /> : (
            <ul className="space-y-1">
              {orgs.map((o) => (
                <li key={o.id}>
                  <button
                    onClick={() => setSelected(o.id)}
                    className={`w-full rounded-md px-3 py-2 text-left text-sm ${selected === o.id ? 'bg-[var(--color-accent-dim)]' : 'hover:bg-[var(--color-panel2)]'}`}
                  >
                    <div>{o.name}</div>
                    <div className="text-xs text-[var(--color-muted)]">{o.role}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="p-4 lg:col-span-2">
          <h3 className="mb-3 text-sm font-medium text-[var(--color-muted)]">Members</h3>
          {!members ? <Loading /> : members.length === 0 ? <Empty title="No members" /> : (
            <table className="mb-4 w-full text-sm">
              <tbody>
                {members.map((m) => (
                  <tr key={m.user_id} className="border-b border-[var(--color-border)]/50">
                    <td className="py-2">{m.username}</td>
                    <td className="py-2"><Badge tone={m.role === 'owner' ? 'accent' : 'muted'}>{m.role}</Badge></td>
                    <td className="py-2 text-right">
                      {canAdmin && m.role !== 'owner' && m.user_id !== me?.id && (
                        <Button variant="ghost" onClick={() => removeMember(m.user_id)}>Remove</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {canAdmin && (
            <form onSubmit={addMember} className="flex gap-2 border-t border-[var(--color-border)] pt-4">
              <Input placeholder="Username" value={newUser} onChange={(e) => setNewUser(e.target.value)} required />
              <Select value={newRole} onChange={(e) => setNewRole(e.target.value)} className="w-32">
                <option value="member">member</option>
                <option value="admin">admin</option>
                <option value="viewer">viewer</option>
              </Select>
              <Button type="submit" variant="primary" disabled={busy}>Add</Button>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
