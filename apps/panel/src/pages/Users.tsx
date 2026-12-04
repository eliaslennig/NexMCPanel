import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  Avatar, Badge, Button, Card, ConfirmDialog, Empty, ErrorBox, Field, Input, Loading,
  Modal, PageHeader, Select, statusTone,
} from '../components/ui';
import { useToast } from '../components/Toast';
import {
  IconCheck, IconChevronRight, IconKey, IconEdit, IconPlus, IconShield, IconTrash, IconUser,
} from '../components/icons';
import { GameIcon } from '../components/GameIcon';

interface User {
  id: string; username: string; display_name: string; is_admin: boolean;
  status: string; created_at: string; last_login_at?: string;
}
interface Server { id: string; name: string; game: string; status: string; owner_id: string }
interface Grant { server_id: string; name: string; game: string; status: string; role: string; permissions: string[] }

// Permission catalog mirrored from the backend (internal/api/server_perms.go).
const SERVER_PERMS: { id: string; label: string; hint: string }[] = [
  { id: 'view', label: 'View', hint: 'see server, stats, console output, read files' },
  { id: 'console', label: 'Console', hint: 'send commands to the console' },
  { id: 'power', label: 'Power', hint: 'start, stop, restart' },
  { id: 'files', label: 'Files', hint: 'create, edit, upload, delete files' },
  { id: 'backups', label: 'Backups', hint: 'create, restore, delete backups' },
  { id: 'players', label: 'Players', hint: 'edit ops.json and whitelist.json' },
  { id: 'settings', label: 'Settings', hint: 'rename, memory, env vars' },
  { id: 'delete', label: 'Delete', hint: 'delete the whole server' },
];

export default function Users() {
  const { me } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState<User[] | null>(null);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<User | null>(null);
  const [accessTarget, setAccessTarget] = useState<User | null>(null);
  const [delUser, setDelUser] = useState<User | null>(null);

  const load = () => {
    api.get<{ data: User[] }>('/api/v1/users')
      .then((r) => setUsers(r.data))
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const remove = async () => {
    if (!delUser) return;
    try {
      await api.del(`/api/v1/users/${delUser.id}`);
      toast.success(`User "${delUser.username}" deleted`);
      setDelUser(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  if (me && !me.is_admin) {
    return (
      <div className="fade-in">
        <PageHeader title="User accounts" />
        <Card><Empty title="Admin access required" hint="Only administrators can manage user accounts" /></Card>
      </div>
    );
  }

  return (
    <div className="fade-in">
      <PageHeader
        title="User accounts"
        subtitle="Create accounts, grant admin rights and control which servers each user can access"
        actions={<Button variant="primary" onClick={() => setShowCreate(true)}><IconPlus width={15} height={15} /> New user</Button>}
      />
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      {!users ? <Loading /> : users.length === 0 ? (
        <Card><Empty title="No users" hint="Create the first additional account" /></Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th">User</th><th className="th">Status</th><th className="th">Created</th>
                <th className="th">Last login</th><th className="th text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-[var(--color-panel2)]/50">
                  <td className="td">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={u.display_name || u.username} />
                      <div>
                        <div className="flex items-center gap-1.5 font-medium">
                          {u.username}
                          {u.is_admin && <Badge tone="purple"><IconShield width={10} height={10} className="mr-0.5 inline" />admin</Badge>}
                          {u.id === me?.id && <Badge tone="info">you</Badge>}
                        </div>
                        {u.display_name && u.display_name !== u.username && (
                          <div className="text-xs text-[var(--color-faint)]">{u.display_name}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="td"><Badge tone={u.status === 'active' ? 'ok' : 'warn'}>{u.status}</Badge></td>
                  <td className="td text-xs text-[var(--color-muted)]">{new Date(u.created_at).toLocaleDateString()}</td>
                  <td className="td text-xs text-[var(--color-muted)]">
                    {u.last_login_at ? new Date(u.last_login_at).toLocaleString() : 'never'}
                  </td>
                  <td className="td">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" className="btn-sm" title="Server access" onClick={() => setAccessTarget(u)}>
                        <IconKey width={13} height={13} />
                      </Button>
                      <Button variant="ghost" className="btn-sm" title="Edit" onClick={() => setEditTarget(u)}>
                        <IconEdit width={13} height={13} />
                      </Button>
                      {u.id !== me?.id && (
                        <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" title="Delete" onClick={() => setDelUser(u)}>
                          <IconTrash width={13} height={13} />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {showCreate && <CreateUserModal onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); toast.success('User created'); }} />}
      {editTarget && <EditUserModal user={editTarget} onClose={() => setEditTarget(null)} onSaved={() => { setEditTarget(null); load(); toast.success('User updated'); }} />}
      {accessTarget && <AccessModal user={accessTarget} onClose={() => setAccessTarget(null)} />}
      <ConfirmDialog
        open={!!delUser}
        onClose={() => setDelUser(null)}
        onConfirm={remove}
        title={`Delete account "${delUser?.username ?? ''}"`}
        confirmText="Delete account"
      >
        The account and its sessions are removed permanently. This cannot be undone.
      </ConfirmDialog>
    </div>
  );
}

// ---- create -----------------------------------------------------------------

function CreateUserModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/v1/users', { username, display_name: displayName, password, is_admin: isAdmin });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open onClose={onClose} title="New user account"
      subtitle="They can sign in right away, server access is granted per server"
      icon={<IconUser width={17} height={17} />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="new-user-form" variant="primary" disabled={busy}>{busy ? 'Creating…' : 'Create user'}</Button>
        </>
      }
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form id="new-user-form" onSubmit={submit} className="space-y-4">
        <Field label="Username">
          <Input placeholder="playername" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
        </Field>
        <Field label="Display name" hint="Optional">
          <Input placeholder="Steve" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="Password">
          <Input type="password" placeholder="Min. 8 characters" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel2)]/50 px-3.5 py-2.5 text-sm">
          <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} className="h-4 w-4 accent-[var(--color-accent)]" />
          <span className="flex items-center gap-1.5"><IconShield width={14} height={14} className="text-[var(--color-purple)]" /> Administrator</span>
          <span className="ml-auto text-xs text-[var(--color-faint)]">full access to everything</span>
        </label>
      </form>
    </Modal>
  );
}

// ---- edit -------------------------------------------------------------------

function EditUserModal({ user, onClose, onSaved }: { user: User; onClose: () => void; onSaved: () => void }) {
  const [displayName, setDisplayName] = useState(user.display_name);
  const [isAdmin, setIsAdmin] = useState(user.is_admin);
  const [status, setStatus] = useState(user.status);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.patch(`/api/v1/users/${user.id}`, {
        display_name: displayName, is_admin: isAdmin, status,
        ...(password ? { password } : {}),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open onClose={onClose} title={`Edit ${user.username}`}
      subtitle={user.display_name || 'Account settings'}
      icon={<IconEdit width={17} height={17} />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="edit-user-form" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
        </>
      }
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form id="edit-user-form" onSubmit={submit} className="space-y-4">
        <Field label="Display name">
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Status">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="active">active</option>
              <option value="suspended">suspended</option>
              <option value="disabled">disabled</option>
            </Select>
          </Field>
          <Field label="Reset password" hint="Leave empty to keep">
            <Input type="password" placeholder="New password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={password ? 8 : undefined} autoComplete="new-password" />
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel2)]/50 px-3.5 py-2.5 text-sm">
          <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} className="h-4 w-4 accent-[var(--color-accent)]" />
          <span className="flex items-center gap-1.5"><IconShield width={14} height={14} className="text-[var(--color-purple)]" /> Administrator</span>
        </label>
      </form>
    </Modal>
  );
}

// ---- per-server access ------------------------------------------------------

function AccessModal({ user, onClose }: { user: User; onClose: () => void }) {
  const toast = useToast();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [grants, setGrants] = useState<Record<string, Grant>>({});
  const [ownedIds, setOwnedIds] = useState<Set<string>>(new Set());
  const [permServer, setPermServer] = useState<Server | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ data: Server[] }>('/api/v1/servers')
      .then((r) => {
        setServers(r.data);
        setOwnedIds(new Set(r.data.filter((s) => s.owner_id === user.id).map((s) => s.id)));
      })
      .catch((e) => setError(e.message));
    api.get<{ data: Grant[] }>(`/api/v1/users/${user.id}/servers`)
      .then((r) => setGrants(Object.fromEntries(r.data.map((g) => [g.server_id, g]))))
      .catch(() => {});
  }, [user.id]);

  const permsOf = (serverId: string): string[] => grants[serverId]?.permissions ?? [];

  // Persist an explicit permission set; null revokes the grant entirely.
  const saveAccess = async (serverId: string, perms: string[] | null) => {
    const prev = grants[serverId];
    if (perms === null) {
      setGrants((g) => { const n = { ...g }; delete n[serverId]; return n; });
    } else {
      setGrants((g) => ({
        ...g,
        [serverId]: { ...(prev ?? { server_id: serverId, name: '', game: '', status: '', role: 'custom' }), role: 'custom', permissions: perms },
      }));
    }
    try {
      if (perms === null) {
        await api.del(`/api/v1/users/${user.id}/servers/${serverId}`);
        toast.success('Access revoked');
      } else {
        await api.put(`/api/v1/users/${user.id}/servers/${serverId}`, { permissions: perms });
        toast.success('Permissions updated');
      }
    } catch (e) {
      setGrants((g) => {
        const n = { ...g };
        if (prev) n[serverId] = prev; else delete n[serverId];
        return n;
      });
      toast.error(e instanceof Error ? e.message : 'Update failed');
    }
  };

  const granted = Object.keys(grants).length;

  return (
    <>
      <Modal
        open={!permServer} onClose={onClose}
        title={`Server access: ${user.username}`}
        subtitle="Select a server to configure its permissions"
        icon={<IconShield width={17} height={17} />}
        wide
      >
        {error && <div className="mb-4"><ErrorBox message={error} /></div>}
        {!servers ? <Loading /> : servers.length === 0 ? (
          <Empty title="No servers" hint="Create a server first, then grant access here" />
        ) : (
          <>
            <p className="mb-3 text-sm text-[var(--color-muted)]">
              {granted === 0
                ? `${user.username} has no granted server access. Owners always have full access to their own servers.`
                : `${granted} server${granted === 1 ? '' : 's'} granted to ${user.username}.`}
            </p>
            <div className="max-h-[55vh] space-y-1.5 overflow-y-auto pr-1">
              {servers.map((s) => {
                const isOwner = ownedIds.has(s.id) || s.owner_id === user.id;
                const perms = permsOf(s.id);
                const hasAccess = perms.length > 0;
                return (
                  <button
                    key={s.id} type="button" onClick={() => !isOwner && setPermServer(s)}
                    className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      hasAccess
                        ? 'border-[var(--color-accent)]/40 bg-[rgba(91,140,255,0.05)] hover:bg-[rgba(91,140,255,0.09)]'
                        : 'border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 hover:bg-[var(--color-panel2)]/70'
                    } ${isOwner ? 'cursor-default' : ''}`}
                  >
                    <GameIcon game={s.game} size={26} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{s.name}</div>
                      <div className="text-[11px] text-[var(--color-faint)]">{s.game} · {s.status}</div>
                    </div>
                    {isOwner ? (
                      <Badge tone="accent">owner · full access</Badge>
                    ) : hasAccess ? (
                      <Badge tone="accent">{perms.length} permission{perms.length === 1 ? '' : 's'}</Badge>
                    ) : (
                      <Badge tone="muted">no access</Badge>
                    )}
                    {!isOwner && <IconChevronRight width={15} height={15} className="shrink-0 text-[var(--color-faint)]" />}
                  </button>
                );
              })}
            </div>
          </>
        )}
        <div className="mt-4 flex justify-end">
          <Button variant="primary" onClick={onClose}><IconCheck width={15} height={15} /> Done</Button>
        </div>
      </Modal>

      {permServer && (
        <ServerPermsModal
          server={permServer}
          perms={permsOf(permServer.id)}
          hasGrant={!!grants[permServer.id]}
          onBack={() => setPermServer(null)}
          onSave={(perms) => saveAccess(permServer.id, perms)}
        />
      )}
    </>
  );
}

// Per-server permission editor: explicit toggles only, no presets.
function ServerPermsModal({ server, perms, hasGrant, onBack, onSave }: {
  server: Server;
  perms: string[];
  hasGrant: boolean;
  onBack: () => void;
  onSave: (perms: string[] | null) => void;
}) {
  const [sel, setSel] = useState<Set<string>>(new Set(['view', ...perms]));

  const toggle = (id: string) => {
    if (id === 'view') return; // required for any access
    setSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      const arr = [...next];
      if (!arr.includes('view')) arr.push('view');
      onSave(arr.length ? arr : null);
      return next;
    });
  };

  const removeAll = () => {
    onSave(null);
    onBack();
  };

  return (
    <Modal
      open onClose={onBack} onBack={onBack}
      title={server.name}
      subtitle={`${server.game} · ${server.status}`}
      footer={
        <>
          {hasGrant && (
            <Button variant="danger" className="mr-auto" onClick={removeAll}>
              <IconTrash width={14} height={14} /> Remove access
            </Button>
          )}
          <Button variant="primary" onClick={onBack}><IconCheck width={15} height={15} /> Done</Button>
        </>
      }
    >
      <div className="space-y-1.5">
        {SERVER_PERMS.map((p) => {
          const on = sel.has(p.id);
          const locked = p.id === 'view';
          return (
            <button
              key={p.id} type="button"
              disabled={locked}
              onClick={() => toggle(p.id)}
              className={`flex w-full items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                on
                  ? 'border-[var(--color-accent)]/50 bg-[rgba(91,140,255,0.07)]'
                  : 'border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 hover:bg-[var(--color-panel2)]/70'
              } ${locked ? 'cursor-default' : ''}`}
            >
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-medium ${on ? 'text-[var(--color-text)]' : 'text-[var(--color-muted)]'}`}>{p.label}</span>
                <span className="block text-[11px] text-[var(--color-faint)]">{p.hint}</span>
              </span>
              <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? 'bg-[var(--color-accent)]' : 'bg-[var(--color-panel3)]'}`}>
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-[var(--color-faint)]">
        <span className="font-medium text-[var(--color-muted)]">View</span> is always required: it allows seeing the server, its console output and reading files.
        Use <span className="font-medium text-[var(--color-muted)]">Remove access</span> to revoke all permissions.
      </p>
    </Modal>
  );
}