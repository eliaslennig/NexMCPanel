import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, Modal,
  PageHeader, Select, statusTone,
} from '../components/ui';
import {
  IconGamepad, IconGrid, IconList, IconPlus, IconSearch, IconServer,
} from '../components/icons';

interface Server {
  id: string; name: string; game: string; version: string; status: string;
  memory_mb: number; cpu_percent: number; disk_mb: number; ports: number[];
  node_id?: string; org_id: string; created_at: string;
}
interface Template {
  id: string; name: string; version: string; game: string;
  memory_mb: number; default_port: number; udp_ports: number[];
}
interface Node { id: string; name: string; status: string; org_id?: string; }

const GAME_COLORS: Record<string, string> = {
  minecraft_java: 'from-emerald-500/30 to-emerald-700/10 text-emerald-400',
  minecraft_bedrock: 'from-sky-500/30 to-sky-700/10 text-sky-400',
  valheim: 'from-amber-500/30 to-amber-700/10 text-amber-400',
  cs2: 'from-orange-500/30 to-orange-700/10 text-orange-400',
  '7dtd': 'from-red-500/30 to-red-700/10 text-red-400',
  terraria: 'from-lime-500/30 to-lime-700/10 text-lime-400',
  palworld: 'from-fuchsia-500/30 to-fuchsia-700/10 text-fuchsia-400',
  rust: 'from-orange-600/30 to-red-800/10 text-orange-300',
  ark: 'from-teal-500/30 to-teal-700/10 text-teal-300',
  conan_exiles: 'from-yellow-600/30 to-yellow-800/10 text-yellow-400',
  eco: 'from-green-600/30 to-green-800/10 text-green-400',
  project_zomboid: 'from-stone-500/30 to-stone-700/10 text-stone-300',
  dayz: 'from-lime-700/30 to-stone-800/10 text-lime-300',
  factorio: 'from-amber-600/30 to-red-700/10 text-amber-300',
  v_rising: 'from-red-700/30 to-red-950/10 text-red-400',
};

export function gameBadgeClass(game: string): string {
  return GAME_COLORS[game] ?? 'from-[var(--color-accent)]/25 to-[var(--color-accent)]/5 text-[var(--color-accent-bright)]';
}

export default function Servers() {
  const { me } = useAuth();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const org = me?.organizations?.[0];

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
        title="Game Servers"
        subtitle="Create, monitor and control your game server instances"
        actions={org ? <Button variant="primary" onClick={() => setShowCreate(true)}><IconPlus width={15} height={15} /> New server</Button> : undefined}
      />

      {servers && servers.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative">
            <IconSearch width={15} height={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-faint)]" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search servers…" className="w-56 pl-9" />
          </div>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
            <option value="">All statuses</option>
            {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
          <div className="ml-auto flex rounded-lg border border-[var(--color-border)] p-0.5">
            <button onClick={() => setView('grid')} title="Grid view"
              className={`rounded-md p-1.5 ${view === 'grid' ? 'bg-[var(--color-panel3)] text-[var(--color-text)]' : 'text-[var(--color-muted)]'}`}>
              <IconGrid width={15} height={15} />
            </button>
            <button onClick={() => setView('list')} title="List view"
              className={`rounded-md p-1.5 ${view === 'list' ? 'bg-[var(--color-panel3)] text-[var(--color-text)]' : 'text-[var(--color-muted)]'}`}>
              <IconList width={15} height={15} />
            </button>
          </div>
        </div>
      )}

      {error && <ErrorBox message={error} />}
      {!servers || !filtered ? <Loading /> : filtered.length === 0 ? (
        <Card><Empty
          title={servers.length === 0 ? 'No servers yet' : 'No matching servers'}
          hint={servers.length === 0 ? 'Create your first game server to get started' : 'Try a different search or filter'}
          action={servers.length === 0 && org ? <Button variant="primary" onClick={() => setShowCreate(true)}><IconPlus width={15} height={15} /> Create server</Button> : undefined}
        /></Card>
      ) : view === 'grid' ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((s) => <ServerCard key={s.id} server={s} />)}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th">Name</th><th className="th">Game</th><th className="th">Version</th>
                <th className="th">Resources</th><th className="th">Ports</th><th className="th">Status</th><th className="th">Updated</th>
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
                  <td className="td mono text-xs text-[var(--color-muted)]">{s.ports?.join(', ') || '—'}</td>
                  <td className="td"><Badge tone={statusTone(s.status)}>{s.status}</Badge></td>
                  <td className="td text-xs text-[var(--color-muted)]">{new Date(s.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {showCreate && org && (
        <CreateServerModal orgId={org.id} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />
      )}
    </div>
  );
}

function ServerCard({ server: s }: { server: Server }) {
  const nav = useNavigate();
  return (
    <Card className="card-hover cursor-pointer p-4" >
      <div onClick={() => nav(`/servers/${s.id}`)}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${gameBadgeClass(s.game)}`}>
              <IconGamepad width={19} height={19} />
            </div>
            <div className="min-w-0">
              <div className="truncate font-semibold">{s.name}</div>
              <div className="text-xs text-[var(--color-faint)]">{s.game} · v{s.version}</div>
            </div>
          </div>
          <Badge tone={statusTone(s.status)}>{s.status}</Badge>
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
            <div className="text-[10px] uppercase tracking-wide text-[var(--color-faint)]">Ports</div>
          </div>
        </div>
      </div>
    </Card>
  );
}

// ---- Create modal -----------------------------------------------------------

function CreateServerModal({ orgId, onClose, onCreated }: { orgId: string; onClose: () => void; onCreated: () => void }) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [version, setVersion] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [memory, setMemory] = useState('2048');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ data: Template[] }>('/api/v1/templates').then((r) => {
      setTemplates(r.data);
      if (r.data.length) setTemplateId(r.data[0].id);
    }).catch((e) => setError(e.message));
    api.get<{ data: Node[] }>('/api/v1/nodes').then((r) => {
      const mine = r.data.filter((n) => !n.org_id || n.org_id === orgId);
      setNodes(mine);
      if (mine.length) setNodeId(mine[0].id);
    }).catch(() => {});
  }, [orgId]);

  const tpl = templates.find((t) => t.id === templateId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/v1/servers', {
        name, org_id: orgId, template_id: templateId, version,
        node_id: nodeId, memory_mb: parseInt(memory, 10) || undefined,
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create server');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Create game server" wide>
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Server name">
          <Input placeholder="e.g. Survival World" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </Field>

        <Field label="Game">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => { setTemplateId(t.id); if (memory === '2048') setMemory(String(t.memory_mb)); }}
                className={`rounded-xl border p-3 text-left transition-all ${
                  templateId === t.id
                    ? 'border-[var(--color-accent)] bg-[rgba(91,140,255,0.08)]'
                    : 'border-[var(--color-border)] bg-[var(--color-panel2)]/50 hover:border-[#31405c]'
                }`}
              >
                <div className={`mb-1.5 flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br ${gameBadgeClass(t.game)}`}>
                  <IconGamepad width={14} height={14} />
                </div>
                <div className="truncate text-[13px] font-semibold">{t.name}</div>
                <div className="text-[11px] text-[var(--color-faint)]">{t.version} · {t.memory_mb} MB</div>
              </button>
            ))}
          </div>
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Version" hint="Blank uses template default">
            <Input placeholder={tpl?.version ?? 'latest'} value={version} onChange={(e) => setVersion(e.target.value)} />
          </Field>
          <Field label="Memory (MB)">
            <Input type="number" value={memory} onChange={(e) => setMemory(e.target.value)} min={128} max={65536} />
          </Field>
        </div>

        <Field label="Node">
          <Select value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
            {nodes.map((n) => <option key={n.id} value={n.id}>{n.name} ({n.status})</option>)}
          </Select>
          {nodes.length === 0 && <p className="mt-1 text-xs text-[var(--color-danger)]">No nodes available — <Link to="/nodes" className="underline">register one first</Link>.</p>}
        </Field>

        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !nodeId || !name.trim()}>
            {busy ? 'Creating…' : 'Create server'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
