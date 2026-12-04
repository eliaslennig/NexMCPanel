import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  Badge, Button, Card, Empty, ErrorBox, Input, Loading,
  PageHeader, Select, Skeleton, statusTone,
} from '../components/ui';
import {
  IconGrid, IconList, IconPlay, IconPlus, IconRefresh, IconSearch, IconStop,
} from '../components/icons';
import { GameIcon } from '../components/GameIcon';
import CreateServerModal from '../components/CreateServerModal';
import { useToast } from '../components/Toast';

interface Server {
  id: string; name: string; game: string; version: string; status: string;
  memory_mb: number; cpu_percent: number; disk_mb: number; ports: number[];
  node_id?: string; created_at: string;
}

export default function Servers() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const toast = useToast();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');

  const load = () => {
    api.get<{ data: Server[] }>('/api/v1/servers')
      .then((r) => setServers(r.data))
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);
  // Light polling so status badges stay fresh.
  useEffect(() => {
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);

  const filtered = useMemo(() => {
    if (!servers) return null;
    let out = servers;
    if (query.trim()) {
      const q = query.toLowerCase();
      out = out.filter((s) => s.name.toLowerCase().includes(q) || s.game.includes(q));
    }
    if (statusFilter) out = out.filter((s) => s.status === statusFilter);
    return out;
  }, [servers, query, statusFilter]);

  const statuses = useMemo(() => [...new Set((servers ?? []).map((s) => s.status))], [servers]);

  return (
    <div className="fade-in">
      <PageHeader
        title={t('servers.title')}
        subtitle={t('servers.subtitle')}
        actions={<Button variant="primary" onClick={() => setShowCreate(true)}><IconPlus width={15} height={15} />{t('common.newServer')}</Button>}
      />

      {servers && servers.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative">
            <IconSearch width={15} height={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-faint)]" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('common.searchServers')} className="w-56 pl-9" />
          </div>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
            <option value="">{t('common.allStatuses')}</option>
            {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
          <div className="ml-auto flex rounded-lg border border-[var(--color-border)] p-0.5">
            <button onClick={() => setView('grid')} title={t('common.gridView')}
              className={`rounded-md p-1.5 ${view === 'grid' ? 'bg-[var(--color-panel3)] text-[var(--color-text)]' : 'text-[var(--color-muted)]'}`}>
              <IconGrid width={15} height={15} />
            </button>
            <button onClick={() => setView('list')} title={t('common.listView')}
              className={`rounded-md p-1.5 ${view === 'list' ? 'bg-[var(--color-panel3)] text-[var(--color-text)]' : 'text-[var(--color-muted)]'}`}>
              <IconList width={15} height={15} />
            </button>
          </div>
        </div>
      )}

      {error && <ErrorBox message={error} />}
      {!servers || !filtered ? (
        view === 'grid' ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Card key={i} className="p-4">
                <div className="flex items-center gap-3">
                  <Skeleton className="h-10 w-10 rounded-xl" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-3.5 w-2/3" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" />
                </div>
              </Card>
            ))}
          </div>
        ) : <Loading />
      ) : filtered.length === 0 ? (
        <Card><Empty
          title={servers.length === 0 ? t('servers.empty') : t('servers.noMatch')}
          hint={servers.length === 0 ? t('servers.emptyHint') : t('servers.noMatchHint')}
          action={servers.length === 0 ? <Button variant="primary" onClick={() => setShowCreate(true)}><IconPlus width={15} height={15} />{t('common.createServer')}</Button> : undefined}
        /></Card>
      ) : view === 'grid' ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((s) => <ServerCard key={s.id} server={s} onChanged={load} toast={toast} />)}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th">{t('common.name')}</th><th className="th">{t('common.type')}</th><th className="th">{t('common.version')}</th>
                <th className="th">{t('common.resources')}</th><th className="th">{t('common.ports')}</th><th className="th">{t('common.status')}</th><th className="th">{t('common.updated')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-[var(--color-panel2)]/50">
                  <td className="td">
                    <Link to={`/servers/${s.id}`} className="font-medium text-[var(--color-accent-bright)] hover:underline">{s.name}</Link>
                  </td>
                  <td className="td text-[var(--color-muted)]">{s.game}</td>
                  <td className="td text-[var(--color-muted)]">v{s.version}</td>
                  <td className="td text-[var(--color-muted)]">{s.memory_mb} MB · {s.cpu_percent}% CPU</td>
                  <td className="td mono text-xs text-[var(--color-muted)]">{s.ports?.join(', ') || '·'}</td>
                  <td className="td"><Badge tone={statusTone(s.status)}>{s.status}</Badge></td>
                  <td className="td text-xs text-[var(--color-muted)]">{new Date(s.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {showCreate && (
        <CreateServerModal onClose={() => setShowCreate(false)} onCreated={(name) => { setShowCreate(false); load(); toast.success(`Server "${name}" erstellt, Installation gestartet`); }} />
      )}
    </div>
  );
}

function ServerCard({ server: s, onChanged, toast }: { server: Server; onChanged: () => void; toast: ReturnType<typeof useToast> }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [busy, setBusy] = useState('');

  const quick = async (e: React.MouseEvent, action: 'start' | 'stop' | 'restart') => {
    e.preventDefault();
    e.stopPropagation();
    setBusy(action);
    try {
      await api.post(`/api/v1/servers/${s.id}/${action}`);
      toast.success(`Aktion ${action} für "${s.name}" gesendet`);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Aktion fehlgeschlagen');
    } finally {
      setBusy('');
    }
  };

  return (
    <Card className="card-hover group relative cursor-pointer overflow-hidden p-4">
      <div onClick={() => nav(`/servers/${s.id}`)}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <GameIcon game={s.game} size={40} />
            <div className="min-w-0">
              <div className="truncate font-semibold">{s.name}</div>
              <div className="text-xs text-[var(--color-faint)]">{s.game} · v{s.version}</div>
            </div>
          </div>
          <Badge tone={statusTone(s.status)}>{s.status}</Badge>
        </div>
        {/* Quick actions on hover */}
        <div className="absolute right-3 top-12 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          {['stopped', 'crashed', 'error'].includes(s.status) && (
            <button title={t('common.start')} disabled={!!busy} onClick={(e) => quick(e, 'start')}
              className="rounded-lg border border-[rgba(63,185,80,0.35)] bg-[rgba(63,185,80,0.1)] p-1.5 text-[var(--color-ok)] hover:bg-[rgba(63,185,80,0.2)] disabled:opacity-50">
              <IconPlay width={13} height={13} />
            </button>
          )}
          {['running', 'starting'].includes(s.status) && (
            <button title={t('common.stop')} disabled={!!busy} onClick={(e) => quick(e, 'stop')}
              className="rounded-lg border border-[rgba(210,153,34,0.35)] bg-[rgba(210,153,34,0.1)] p-1.5 text-[var(--color-warn)] hover:bg-[rgba(210,153,34,0.2)] disabled:opacity-50">
              <IconStop width={13} height={13} />
            </button>
          )}
          {['running', 'stopped'].includes(s.status) && (
            <button title={t('common.restart')} disabled={!!busy} onClick={(e) => quick(e, 'restart')}
              className="rounded-lg border border-[var(--color-border)] bg-[var(--color-panel2)] p-1.5 text-[var(--color-muted)] hover:text-[var(--color-text)] disabled:opacity-50">
              <IconRefresh width={13} height={13} />
            </button>
          )}
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5">
            <div className="text-sm font-semibold">{s.memory_mb}<span className="text-[10px] font-normal text-[var(--color-faint)]"> MB</span></div>
            <div className="text-[10px] uppercase tracking-wide text-[var(--color-faint)]">RAM</div>
          </div>
          <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5">
            <div className="text-sm font-semibold">{s.cpu_percent}<span className="text-[10px] font-normal text-[var(--color-faint)]">%</span></div>
            <div className="text-[10px] uppercase tracking-wide text-[var(--color-faint)]">CPU</div>
          </div>
          <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5">
            <div className="mono text-sm font-semibold">{s.ports?.length ?? 0}</div>
            <div className="text-[10px] uppercase tracking-wide text-[var(--color-faint)]">{t('common.ports')}</div>
          </div>
        </div>
      </div>
    </Card>
  );
}
