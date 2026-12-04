import { FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
const SERVER_PERMS = ['view', 'console', 'power', 'files', 'backups', 'players', 'settings', 'delete'] as const;

export default function Users() {
  const { t } = useTranslation();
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
      toast.success(t('users.deletedToast', { name: delUser.username }));
      setDelUser(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.deleteFailed'));
    }
  };

  if (me && !me.is_admin) {
    return (
      <div className="fade-in">
        <PageHeader title={t('users.title')} />
        <Card><Empty title={t('users.adminRequired')} hint={t('users.adminRequiredHint')} /></Card>
      </div>
    );
  }

  return (
    <div className="fade-in">
      <PageHeader
        title={t('users.title')}
        subtitle={t('users.subtitle')}
        actions={<Button variant="primary" onClick={() => setShowCreate(true)}><IconPlus width={15} height={15} />{t('users.newUser')}</Button>}
      />
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      {!users ? <Loading /> : users.length === 0 ? (
        <Card><Empty title={t('users.empty')} hint={t('users.emptyHint')} /></Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th">{t('common.user')}</th><th className="th">{t('common.status')}</th><th className="th">{t('common.created')}</th>
                <th className="th">{t('users.lastLogin')}</th><th className="th text-right">{t('common.actions')}</th>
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
                    {u.last_login_at ? new Date(u.last_login_at).toLocaleString() : t('users.never')}
                  </td>
                  <td className="td">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" className="btn-sm" title={t('users.serverAccess')} onClick={() => setAccessTarget(u)}>
                        <IconKey width={13} height={13} />
                      </Button>
                      <Button variant="ghost" className="btn-sm" title={t('common.edit')} onClick={() => setEditTarget(u)}>
                        <IconEdit width={13} height={13} />
                      </Button>
                      {u.id !== me?.id && (
                        <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" title={t('common.delete')} onClick={() => setDelUser(u)}>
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

      {showCreate && <CreateUserModal onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); toast.success(t('users.createdToast')); }} />}
      {editTarget && <EditUserModal user={editTarget} onClose={() => setEditTarget(null)} onSaved={() => { setEditTarget(null); load(); toast.success(t('users.updatedToast')); }} />}
      {accessTarget && <AccessModal user={accessTarget} onClose={() => setAccessTarget(null)} />}
      <ConfirmDialog
        open={!!delUser}
        onClose={() => setDelUser(null)}
        onConfirm={remove}
        title={t('users.deleteTitle', { name: delUser?.username ?? '' })}
        confirmText={t('users.deleteAccount')}
      >
        {t('users.deleteBody')}
      </ConfirmDialog>
    </div>
  );
}

// ---- create -----------------------------------------------------------------

function CreateUserModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useTranslation();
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
      setError(err instanceof Error ? err.message : t('users.createFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open onClose={onClose} title={t('users.newAccount')}
      subtitle={t('users.newAccountSubtitle')}
      icon={<IconUser width={17} height={17} />}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="new-user-form" variant="primary" disabled={busy}>{busy ? t('common.creating') : t('users.createUser')}</Button>
        </>
      }
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form id="new-user-form" onSubmit={submit} className="space-y-4">
        <Field label={t('auth.username')}>
          <Input placeholder="playername" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
        </Field>
        <Field label={t('auth.displayName')} hint={t('common.optional')}>
          <Input placeholder="Steve" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label={t('auth.password')}>
          <Input type="password" placeholder={t('auth.minChars')} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel2)]/50 px-3.5 py-2.5 text-sm">
          <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} className="h-4 w-4 accent-[var(--color-accent)]" />
          <span className="flex items-center gap-1.5"><IconShield width={14} height={14} className="text-[var(--color-purple)]" />{t('users.administrator')}</span>
          <span className="ml-auto text-xs text-[var(--color-faint)]">{t('users.adminFullAccess')}</span>
        </label>
      </form>
    </Modal>
  );
}

// ---- edit -------------------------------------------------------------------

function EditUserModal({ user, onClose, onSaved }: { user: User; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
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
      setError(err instanceof Error ? err.message : t('common.updateFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open onClose={onClose} title={t('users.editTitle', { name: user.username })}
      subtitle={user.display_name || t('users.accountSettings')}
      icon={<IconEdit width={17} height={17} />}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="edit-user-form" variant="primary" disabled={busy}>{busy ? t('common.saving') : t('common.saveChanges')}</Button>
        </>
      }
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form id="edit-user-form" onSubmit={submit} className="space-y-4">
        <Field label={t('auth.displayName')}>
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('common.status')}>
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="active">{t('common.active')}</option>
              <option value="suspended">{t('common.suspended')}</option>
              <option value="disabled">{t('common.disabled')}</option>
            </Select>
          </Field>
          <Field label={t('users.resetPassword')} hint={t('users.resetPasswordHint')}>
            <Input type="password" placeholder={t('users.newPassword')} value={password} onChange={(e) => setPassword(e.target.value)} minLength={password ? 8 : undefined} autoComplete="new-password" />
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel2)]/50 px-3.5 py-2.5 text-sm">
          <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} className="h-4 w-4 accent-[var(--color-accent)]" />
          <span className="flex items-center gap-1.5"><IconShield width={14} height={14} className="text-[var(--color-purple)]" />{t('users.administrator')}</span>
        </label>
      </form>
    </Modal>
  );
}

// ---- per-server access ------------------------------------------------------

function AccessModal({ user, onClose }: { user: User; onClose: () => void }) {
  const { t } = useTranslation();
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
        toast.success(t('users.accessRevoked'));
      } else {
        await api.put(`/api/v1/users/${user.id}/servers/${serverId}`, { permissions: perms });
        toast.success(t('users.permsUpdated'));
      }
    } catch (e) {
      setGrants((g) => {
        const n = { ...g };
        if (prev) n[serverId] = prev; else delete n[serverId];
        return n;
      });
      toast.error(e instanceof Error ? e.message : t('common.updateFailed'));
    }
  };

  const granted = Object.keys(grants).length;

  return (
    <>
      <Modal
        open={!permServer} onClose={onClose}
        title={t('users.accessTitle', { name: user.username })}
        subtitle={t('users.accessSubtitle')}
        icon={<IconShield width={17} height={17} />}
        wide
      >
        {error && <div className="mb-4"><ErrorBox message={error} /></div>}
        {!servers ? <Loading /> : servers.length === 0 ? (
          <Empty title={t('common.noServers')} hint={t('users.noServersHint')} />
        ) : (
          <>
            <p className="mb-3 text-sm text-[var(--color-muted)]">
              {granted === 0
                ? t('users.noGrants', { name: user.username })
                : t('users.grantsCount', { count: granted, name: user.username })}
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
                      <Badge tone="accent">{t('users.ownerFullAccess')}</Badge>
                    ) : hasAccess ? (
                      <Badge tone="accent">{t('users.permCount', { count: perms.length })}</Badge>
                    ) : (
                      <Badge tone="muted">{t('users.noAccess')}</Badge>
                    )}
                    {!isOwner && <IconChevronRight width={15} height={15} className="shrink-0 text-[var(--color-faint)]" />}
                  </button>
                );
              })}
            </div>
          </>
        )}
        <div className="mt-4 flex justify-end">
          <Button variant="primary" onClick={onClose}><IconCheck width={15} height={15} />{t('common.done')}</Button>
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
  const { t } = useTranslation();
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
              <IconTrash width={14} height={14} />{t('users.removeAccess')}
            </Button>
          )}
          <Button variant="primary" onClick={onBack}><IconCheck width={15} height={15} />{t('common.done')}</Button>
        </>
      }
    >
      <div className="space-y-1.5">
        {SERVER_PERMS.map((pid) => {
          const on = sel.has(pid);
          const locked = pid === 'view';
          return (
            <button
              key={pid} type="button"
              disabled={locked}
              onClick={() => toggle(pid)}
              className={`flex w-full items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                on
                  ? 'border-[var(--color-accent)]/50 bg-[rgba(91,140,255,0.07)]'
                  : 'border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 hover:bg-[var(--color-panel2)]/70'
              } ${locked ? 'cursor-default' : ''}`}
            >
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-medium ${on ? 'text-[var(--color-text)]' : 'text-[var(--color-muted)]'}`}>{t(`users.perms.${pid}.label`)}</span>
                <span className="block text-[11px] text-[var(--color-faint)]">{t(`users.perms.${pid}.hint`)}</span>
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