import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, wsUrl } from '../api/client';
import {
  Badge, Button, Card, ConfirmDialog, Empty, ErrorBox, Field, Input, Loading, Modal,
  PageHeader, Progress, Select, Sparkline, SuccessBox, Tabs, Textarea, statusTone,
} from '../components/ui';
import {
  IconBolt, IconCheck, IconChevronRight, IconClock, IconConsole, IconCopy, IconCpu,
  IconDownload, IconEdit, IconFile, IconFolder, IconMemory, IconPlay, IconPlus,
  IconPackage, IconRefresh, IconSearch, IconServer, IconSettings, IconSliders, IconStop, IconTrash, IconUpload, IconUsers,
} from '../components/icons';
import { GameIcon } from '../components/GameIcon';
import PluginBrowser from '../components/PluginBrowser';
import { useToast } from '../components/Toast';

interface Server {
  id: string; name: string; game: string; version: string; status: string;
  memory_mb: number; memory_min_mb?: number; cpu_percent: number; disk_mb: number; ports: number[];
  node_id?: string; description: string; env: Record<string, string>;
  network?: string; backup_interval_min?: number; backup_keep?: number; backup_world_only?: boolean;
  created_at: string; started_at?: string; stopped_at?: string;
}
interface Backup { id: string; name: string; status: string; size_bytes?: number; created_at: string; }
interface FSEntry { name: string; is_dir: boolean; size: number; modified: number; }
interface ServerStats {
  status?: string; container_id?: string;
  stats?: { server_id: string; status: string; cpu_percent: number; memory_bytes: number; memory_used_bytes: number };
  history?: { ts: number; cpu_percent: number; memory_used_bytes: number }[];
}

const TABS = [
  { id: 'overview', label: 'Overview', icon: <IconServer width={14} height={14} /> },
  { id: 'console', label: 'Console', icon: <IconConsole width={14} height={14} /> },
  { id: 'players', label: 'Players', icon: <IconUsers width={14} height={14} /> },
  { id: 'plugins', label: 'Plugins', icon: <IconPackage width={14} height={14} /> },
  { id: 'properties', label: 'Properties', icon: <IconSliders width={14} height={14} /> },
  { id: 'files', label: 'Files', icon: <IconFolder width={14} height={14} /> },
  { id: 'backups', label: 'Backups', icon: <IconDownload width={14} height={14} /> },
  { id: 'settings', label: 'Settings', icon: <IconSettings width={14} height={14} /> },
];

export default function ServerDetail() {
  const { id } = useParams<{ id: string }>();
  const [server, setServer] = useState<Server | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [actionBusy, setActionBusy] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [jobProgress, setJobProgress] = useState<number | null>(null);
  const toast = useToast();

  const load = useCallback(() => {
    api.get<{ data: Server }>(`/api/v1/servers/${id}`)
      .then((r) => setServer(r.data))
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(load, [load]);
  useEffect(() => {
    if (!server) return;
    if (!['installing', 'starting', 'stopping'].includes(server.status)) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [server?.status, load]);

  // Poll active job progress while the server is transitioning.
  useEffect(() => {
    if (!server || !['installing', 'starting', 'stopping'].includes(server.status)) {
      setJobProgress(null);
      return;
    }
    let dead = false;
    const poll = () => {
      api.get<{ data: { type: string; status: string; progress: number }[] }>(`/api/v1/jobs?server_id=${id}`)
        .then((r) => {
          if (dead) return;
          const j = r.data.find((x) => ['queued', 'claimed', 'running'].includes(x.status));
          setJobProgress(j ? j.progress : null);
        })
        .catch(() => {});
    };
    poll();
    const t = setInterval(poll, 2000);
    return () => { dead = true; clearInterval(t); };
  }, [server?.status, id]);

  const action = async (name: string) => {
    setActionBusy(name);
    try {
      await api.post(`/api/v1/servers/${id}/${name}`);
      toast.success(`${name[0].toUpperCase() + name.slice(1)} request sent`);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setActionBusy('');
    }
  };

  const doDelete = async () => {
    setActionBusy('delete');
    try {
      await api.del(`/api/v1/servers/${id}?confirm=${encodeURIComponent(server!.name)}`);
      toast.success(`Server "${server!.name}" deleted`);
      window.location.href = '/servers';
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
      setActionBusy('');
      setConfirmDelete(false);
    }
  };

  if (error) return <div className="fade-in"><ErrorBox message={error} /></div>;
  if (!server) return <Loading />;

  const canStart = ['stopped', 'crashed', 'error'].includes(server.status);
  const canStop = ['running', 'starting'].includes(server.status);
  const canRestart = ['running', 'stopped'].includes(server.status);
  const canKill = ['running', 'starting', 'stopping'].includes(server.status);
  const canDelete = !['installing', 'starting'].includes(server.status);

  return (
    <div className="fade-in">
      {/* Server header */}
      <div className="card mb-5 flex flex-wrap items-center gap-4 p-4">
        <GameIcon game={server.game} size={48} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <h1 className="truncate text-lg font-bold">{server.name}</h1>
            <Badge tone={statusTone(server.status)}>{server.status}</Badge>
          </div>
          <div className="mt-0.5 text-xs text-[var(--color-faint)]">
            {server.game} · v{server.version}
            {server.ports?.length ? ` · port ${server.ports.join(', ')}` : ''}
            {server.description ? ` · ${server.description}` : ''}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canStart && <Button variant="success" className="btn-sm" disabled={!!actionBusy} onClick={() => action('start')}><IconPlay width={13} height={13} /> Start</Button>}
          {canStop && <Button className="btn-sm" disabled={!!actionBusy} onClick={() => action('stop')}><IconStop width={13} height={13} /> Stop</Button>}
          {canRestart && <Button className="btn-sm" disabled={!!actionBusy} onClick={() => action('restart')}><IconRefresh width={13} height={13} /> Restart</Button>}
          {canKill && <Button variant="danger" className="btn-sm" disabled={!!actionBusy} onClick={() => action('kill')}>Kill</Button>}
          {canDelete && <Button variant="danger" className="btn-sm" disabled={!!actionBusy} onClick={() => setConfirmDelete(true)}><IconTrash width={13} height={13} /> Delete</Button>}
        </div>
      </div>

      {jobProgress !== null && (
        <Card className="mb-5 flex items-center gap-4 p-4">
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--color-muted)]">{server.status === 'installing' ? 'Installing…' : `${server.status}…`}</span>
              <span className="mono text-[var(--color-faint)]">{jobProgress}%</span>
            </div>
            <Progress value={jobProgress} />
          </div>
        </Card>
      )}

      <Tabs tabs={TABS.map((t) => t.id === 'plugins'
        ? { ...t, label: ['fabric', 'forge', 'neoforge', 'quilt'].includes(server.game) ? 'Mods' : 'Plugins' }
        : t)} active={tab} onChange={setTab} />

      {tab === 'overview' && <OverviewTab server={server} />}
      {tab === 'console' && <ConsoleTab server={server} />}
      {tab === 'players' && <PlayersTab server={server} />}
      {tab === 'plugins' && <PluginBrowser server={server} />}
      {tab === 'properties' && <PropertiesTab server={server} />}
      {tab === 'files' && <FilesTab server={server} />}
      {tab === 'backups' && <BackupsTab server={server} />}
      {tab === 'settings' && <SettingsTab server={server} onSaved={load} />}

      <Modal
        open={confirmDelete} onClose={() => setConfirmDelete(false)}
        title="Delete server"
        subtitle="This cannot be undone"
        icon={<IconTrash width={17} height={17} />}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger" disabled={!!actionBusy} onClick={doDelete}>
              {actionBusy === 'delete' ? 'Deleting…' : 'Delete permanently'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--color-muted)]">
          This will permanently delete <span className="font-semibold text-[var(--color-text)]">{server.name}</span> and all of its files and backups.
        </p>
      </Modal>
    </div>
  );
}

// ---- Overview ---------------------------------------------------------------

function OverviewTab({ server }: { server: Server }) {
  const [stats, setStats] = useState<ServerStats | null>(null);

  useEffect(() => {
    let dead = false;
    const poll = () => {
      api.get<ServerStats>(`/api/v1/servers/${server.id}/stats`)
        .then((r) => { if (!dead) setStats(r); })
        .catch(() => {});
    };
    poll();
    const t = setInterval(poll, 3000);
    return () => { dead = true; clearInterval(t); };
  }, [server.id]);

  const st = stats?.stats;
  const hist = stats?.history ?? [];
  const memLimitMB = server.memory_mb || 1;
  const cpuHist = hist.map((h) => h.cpu_percent);
  const memHist = hist.map((h) => (h.memory_used_bytes / 1024 / 1024 / memLimitMB) * 100);
  const memUsedMB = st ? st.memory_used_bytes / 1024 / 1024 : 0;
  const memPct = Math.min(100, (memUsedMB / memLimitMB) * 100);
  const cpuPct = st?.cpu_percent ?? 0;

  const uptime = server.started_at
    ? fmtDuration(Date.now() - new Date(server.started_at).getTime())
    : '·';

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {/* Live resource gauges */}
      <Card className="p-5 lg:col-span-2">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Resource usage</h3>
          <Badge tone={statusTone(stats?.status ?? server.status)}>{stats?.status ?? server.status}</Badge>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Gauge icon={<IconCpu width={16} height={16} />} label="CPU" value={cpuPct} display={`${cpuPct.toFixed(1)}%`} />
          <Gauge icon={<IconMemory width={16} height={16} />} label="Memory" value={memPct}
            display={`${memUsedMB.toFixed(0)} / ${memLimitMB} MB`} />
        </div>
        {cpuHist.length > 1 && (
          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-[var(--color-panel2)]/60 p-2.5">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">CPU history</div>
              <div className="h-10"><Sparkline values={cpuHist} color="var(--color-accent)" height={40} /></div>
            </div>
            <div className="rounded-lg bg-[var(--color-panel2)]/60 p-2.5">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">Memory history</div>
              <div className="h-10"><Sparkline values={memHist} color="var(--color-purple)" height={40} /></div>
            </div>
          </div>
        )}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat label="Uptime" value={uptime} />
          <MiniStat label="Ports" value={server.ports?.join(', ') || '·'} mono />
          <MiniStat label="Disk limit" value={`${server.disk_mb} MB`} />
          <MiniStat label="CPU limit" value={`${server.cpu_percent}%`} />
        </div>
        {!st && (
          <p className="mt-4 text-xs text-[var(--color-faint)]">
            {server.status === 'running' ? 'Waiting for metrics from the node agent…' : 'Start the server to see live resource usage.'}
          </p>
        )}
      </Card>

      {/* Details */}
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold">Details</h3>
        <dl className="space-y-2.5 text-sm">
          <DetailRow label="Game" value={`${server.game} · v${server.version}`} />
          <DetailRow label="Node" value={server.node_id ? server.node_id.slice(0, 8) + '…' : '·'} />
          <DetailRow label="Created" value={new Date(server.created_at).toLocaleString()} />
          {server.started_at && <DetailRow label="Last start" value={new Date(server.started_at).toLocaleString()} />}
          {server.stopped_at && <DetailRow label="Last stop" value={new Date(server.stopped_at).toLocaleString()} />}
        </dl>
        {Object.keys(server.env ?? {}).length > 0 && (
          <>
            <h4 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wider text-[var(--color-faint)]">Environment</h4>
            <div className="space-y-1">
              {Object.entries(server.env).slice(0, 8).map(([k, v]) => (
                <div key={k} className="mono flex justify-between gap-2 truncate text-xs">
                  <span className="text-[var(--color-muted)]">{k}</span>
                  <span className="truncate text-[var(--color-faint)]">{v}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

function Gauge({ icon, label, value, display }: { icon: React.ReactNode; label: string; value: number; display: string }) {
  const tone = value > 90 ? 'danger' : value > 70 ? 'warn' : 'ok';
  const color = tone === 'danger' ? 'var(--color-danger)' : tone === 'warn' ? 'var(--color-warn)' : 'var(--color-accent-bright)';
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-sm">
        <span className="flex items-center gap-1.5 text-[var(--color-muted)]">{icon}{label}</span>
        <span className="mono font-semibold">{display}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[var(--color-panel3)]">
        <div className="h-full rounded-full transition-all duration-700"
          style={{ width: `${Math.min(100, value)}%`, background: color }} />
      </div>
    </div>
  );
}

function MiniStat({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-lg bg-[var(--color-panel2)]/60 px-3 py-2">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">{label}</div>
      <div className={`mt-0.5 truncate text-sm font-semibold ${mono ? 'mono' : ''}`}>{value}</div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-[var(--color-faint)]">{label}</dt>
      <dd className="truncate font-medium">{value}</dd>
    </div>
  );
}

function fmtDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

// ---- console color rendering -------------------------------------------------

// Maps Minecraft § color codes to our ansi-* classes (approximation of the
// classic 16-color palette).
const MC_COLORS: Record<string, string> = {
  '0': 'ansi-black', '1': 'ansi-blue', '2': 'ansi-green', '3': 'ansi-cyan',
  '4': 'ansi-red', '5': 'ansi-magenta', '6': 'ansi-yellow', '7': 'ansi-white',
  '8': 'ansi-bright-black', '9': 'ansi-bright-blue', a: 'ansi-bright-green',
  b: 'ansi-bright-cyan', c: 'ansi-bright-red', d: 'ansi-bright-magenta',
  e: 'ansi-bright-yellow', f: 'ansi-bright-white',
};
const ANSI_FG: Record<string, string> = {
  '30': 'ansi-black', '31': 'ansi-red', '32': 'ansi-green', '33': 'ansi-yellow',
  '34': 'ansi-blue', '35': 'ansi-magenta', '36': 'ansi-cyan', '37': 'ansi-white',
  '90': 'ansi-bright-black', '91': 'ansi-bright-red', '92': 'ansi-bright-green',
  '93': 'ansi-bright-yellow', '94': 'ansi-bright-blue', '95': 'ansi-bright-magenta',
  '96': 'ansi-bright-cyan', '97': 'ansi-bright-white',
};
const ANSI_ATTR: Record<string, string> = { '1': 'ansi-bold', '3': 'ansi-italic', '4': 'ansi-underline' };
const ANSI_RESET_ATTR = new Set(['22', '23', '24', '29']);

interface StyledSpan { text: string; cls: string }

// renderConsoleLine parses ANSI escape sequences and Minecraft § codes into
// styled spans. Unknown/malformed sequences are passed through as text.
function renderConsoleLine(input: string): StyledSpan[] {
  const spans: StyledSpan[] = [];
  let cls = '';
  let buf = '';
  const push = () => { if (buf) { spans.push({ text: buf, cls }); buf = ''; } };
  const setCls = (add: string[], remove: string[]) => {
    const parts = cls.split(' ').filter(Boolean);
    for (const r of remove) {
      const i = parts.indexOf(r);
      if (i >= 0) parts.splice(i, 1);
    }
    for (const a of add) if (!parts.includes(a)) parts.push(a);
    cls = parts.join(' ');
  };

  const re = /(\x1b\[[0-9;]*m)|(§([0-9a-fk-or]))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    buf += input.slice(last, m.index);
    last = m.index + m[0].length;

    if (m[1]) {
      // ANSI SGR
      push();
      const codes = m[1].slice(2, -1).split(';').filter(Boolean);
      if (codes.length === 0 || codes.includes('0')) { cls = ''; continue; }
      const add: string[] = [];
      const rem: string[] = [];
      for (const c of codes) {
        if (ANSI_FG[c]) { rem.push(...Object.values(ANSI_FG)); add.push(ANSI_FG[c]); }
        else if (ANSI_ATTR[c]) add.push(ANSI_ATTR[c]);
        else if (ANSI_RESET_ATTR.has(c)) rem.push('ansi-bold', 'ansi-italic', 'ansi-underline');
        else if (c === '39') rem.push(...Object.values(ANSI_FG));
      }
      setCls(add, rem);
    } else if (m[3]) {
      // Minecraft § code
      push();
      const c = m[3].toLowerCase();
      if (c === 'r') { cls = ''; continue; }
      if (c === 'l') { setCls(['ansi-bold'], []); continue; }
      if (c === 'o') { setCls(['ansi-italic'], []); continue; }
      if (c === 'n') { setCls(['ansi-underline'], []); continue; }
      if (c === 'k' || c === 'm') continue; // obfuscated/strikethrough: skip styling
      if (MC_COLORS[c]) {
        setCls([MC_COLORS[c]], Object.values(MC_COLORS));
      }
    }
  }
  buf += input.slice(last);
  push();
  return spans;
}

// ---- Console ---------------------------------------------------------------

// Quick commands: entries ending in a space fill the input (need an argument),
// everything else is sent to the server immediately.
const QUICK_COMMANDS = [
  'say ', 'tellraw ', 'op ', 'deop ', 'kick ', 'ban ', 'pardon ',
  'whitelist on', 'whitelist off', 'whitelist ',
  'gamemode ', 'difficulty ', 'time set ', 'weather ',
  'save-all', 'save-off', 'save-on', 'list', 'stop',
];

function QuickCommands({ disabled, onRun }: { disabled: boolean; onRun: (cmd: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1 border-t border-[var(--color-border-soft)] bg-[var(--color-panel2)]/30 px-3 py-1.5">
      <span className="self-center pr-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">Quick</span>
      {QUICK_COMMANDS.map((c) => (
        <button
          key={c}
          disabled={disabled}
          onClick={() => onRun(c)}
          className="mono rounded-md border border-[var(--color-border)] bg-[var(--color-panel2)]/60 px-1.5 py-0.5 text-[10.5px] text-[var(--color-muted)] transition-colors hover:border-[var(--color-accent)]/50 hover:text-[var(--color-text)] disabled:opacity-40"
        >
          {c.trim()}
        </button>
      ))}
    </div>
  );
}

// Commands shown in the Ctrl+K palette. Entries ending in a space take a
// player/argument; the palette fills the input without sending.
const PALETTE_COMMANDS: { cmd: string; desc: string }[] = [
  { cmd: 'say ', desc: 'Broadcast a message to all players' },
  { cmd: 'tellraw ', desc: 'Send a raw JSON message' },
  { cmd: 'msg ', desc: 'Private message a player' },
  { cmd: 'op ', desc: 'Grant operator permissions' },
  { cmd: 'deop ', desc: 'Revoke operator permissions' },
  { cmd: 'kick ', desc: 'Kick a player' },
  { cmd: 'ban ', desc: 'Ban a player' },
  { cmd: 'pardon ', desc: 'Unban a player' },
  { cmd: 'whitelist ', desc: 'Whitelist add/remove/toggle' },
  { cmd: 'gamemode ', desc: 'Set gamemode (survival/creative/etc)' },
  { cmd: 'difficulty ', desc: 'Set difficulty' },
  { cmd: 'time set ', desc: 'Set the world time' },
  { cmd: 'weather ', desc: 'Set weather' },
  { cmd: 'tp ', desc: 'Teleport a player' },
  { cmd: 'give ', desc: 'Give an item' },
  { cmd: 'enchant ', desc: 'Enchant an item' },
  { cmd: 'effect ', desc: 'Apply a potion effect' },
  { cmd: 'execute ', desc: 'Run an execute command' },
  { cmd: 'save-all', desc: 'Save all worlds' },
  { cmd: 'save-off', desc: 'Disable autosave' },
  { cmd: 'save-on', desc: 'Enable autosave' },
  { cmd: 'list', desc: 'List online players' },
  { cmd: 'stop', desc: 'Stop the server' },
];

// Tracks "<name> joined the game" / "left the game" / "lost connection".
const JOIN_RE = /([A-Za-z0-9_]{3,16}) joined the game/;
const LEAVE_RE = /([A-Za-z0-9_]{3,16}) (?:left the game|lost connection)/;

function ConsoleTab({ server }: { server: Server }) {
  const [lines, setLines] = useState<{ ts: string; line: string }[]>([]);
  const [players, setPlayers] = useState<string[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIdx, setPaletteIdx] = useState(0);
  const [cmd, setCmd] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [connState, setConnState] = useState<'connecting' | 'open' | 'closed' | 'error'>('connecting');
  const [autoScroll, setAutoScroll] = useState(true);
  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptsRef = useRef(0);
  const draftRef = useRef('');

  const connect = useCallback(() => {
    if (wsRef.current) wsRef.current.close();
    setConnState('connecting');
    const ws = new WebSocket(wsUrl(`/api/v1/servers/${server.id}/console`));
    wsRef.current = ws;
    ws.onopen = () => { setConnState('open'); attemptsRef.current = 0; };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.line !== undefined) {
          setLines((prev) => {
            const next = [...prev, { ts: new Date().toLocaleTimeString(), line: msg.line }];
            return next.length > 3000 ? next.slice(-3000) : next;
          });
          const jm = msg.line.match(JOIN_RE);
          if (jm) setPlayers((p) => (p.includes(jm[1]) ? p : [...p, jm[1]]));
          const lm = msg.line.match(LEAVE_RE);
          if (lm) setPlayers((p) => p.filter((n) => n !== lm[1]));
        } else if (msg.type === 'error') {
          setLines((prev) => [...prev, { ts: new Date().toLocaleTimeString(), line: `[error] ${msg.message}` }]);
        }
      } catch { /* ignore */ }
    };
    ws.onclose = () => {
      setConnState('closed');
      attemptsRef.current += 1;
      const delay = Math.min(30000, 1000 * attemptsRef.current);
      reconnectRef.current = setTimeout(connect, delay);
    };
    ws.onerror = () => setConnState('error');
  }, [server.id]);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      wsRef.current?.close();
    };
  }, [connect]);

  useEffect(() => {
    if (autoScroll) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [lines, autoScroll]);

  // Ctrl+K / Cmd+K opens the command palette from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        setPaletteQuery('');
        setPaletteIdx(0);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const paletteItems = PALETTE_COMMANDS.filter((c) =>
    c.cmd.toLowerCase().includes(paletteQuery.toLowerCase()) ||
    c.desc.toLowerCase().includes(paletteQuery.toLowerCase())
  ).slice(0, 12);

  const pickPalette = (c: string) => {
    setCmd(c);
    setPaletteOpen(false);
    // Focus the input so args can be typed immediately.
    requestAnimationFrame(() => document.getElementById('mc-console-input')?.focus());
  };

  const send = () => {
    const line = cmd.trim();
    if (!line || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'command', line }));
    setHistory((h) => [line, ...h.filter((x) => x !== line)].slice(0, 100));
    setHistIdx(-1);
    draftRef.current = '';
    setCmd('');
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { send(); return; }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      if (histIdx === -1) draftRef.current = cmd;
      const next = Math.min(histIdx + 1, history.length - 1);
      setHistIdx(next);
      setCmd(history[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) { setHistIdx(-1); setCmd(draftRef.current); }
      else { const next = histIdx - 1; setHistIdx(next); setCmd(history[next]); }
    }
  };

  const copyAll = async () => {
    try { await navigator.clipboard.writeText(lines.map((l) => `[${l.ts}] ${l.line}`).join('\n')); } catch { /* noop */ }
  };

  const stateColor = { connecting: 'warn', open: 'ok', closed: 'muted', error: 'danger' } as const;

  return (
    <Card className="flex h-[640px] flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/50 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className={`h-2 w-2 rounded-full ${connState === 'open' ? 'bg-[var(--color-ok)] pulse-dot' : 'bg-[var(--color-warn)]'}`} />
          <span className="text-xs font-medium text-[var(--color-muted)]">{connState === 'open' ? 'Connected' : `Console ${connState}`}</span>
          {lines.length > 0 && <span className="text-[11px] text-[var(--color-faint)]">{lines.length} lines</span>}
          {players.length > 0 && (
            <span className="flex items-center gap-1 text-[11px] text-[var(--color-ok)]" title="Online players (tracked from log)">
              <IconUsers width={11} height={11} />{players.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--color-muted)]">
            <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} className="accent-[var(--color-accent)]" />
            Auto-scroll
          </label>
          <Button variant="ghost" className="btn-sm" onClick={copyAll} title="Copy console output"><IconCopy width={13} height={13} /></Button>
          <Button variant="ghost" className="btn-sm" onClick={() => setLines([])} title="Clear"><IconTrash width={13} height={13} /></Button>
        </div>
      </div>
      <div ref={scrollRef} onScroll={(e) => {
        const el = e.currentTarget;
        setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
      }}
        className="mono flex-1 overflow-y-auto bg-[#070a0f] p-4 text-[12.5px] leading-[1.6]">
        {lines.length === 0 && (
          <div className="flex h-full items-center justify-center text-[var(--color-faint)]">
            {connState === 'open' ? 'Waiting for output…' : 'Connecting to console…'}
          </div>
        )}
        {lines.map((l, i) => (
          <div key={i} className="console-line">
            <span className="select-none text-[#3d4a63]">[{l.ts}]</span>{' '}
            {l.line.startsWith('[error]') ? (
              <span className="text-[var(--color-danger)]">{l.line}</span>
            ) : (
              renderConsoleLine(l.line).map((s, j) =>
                s.cls ? <span key={j} className={s.cls}>{s.text}</span> : <span key={j}>{s.text}</span>
              )
            )}
          </div>
        ))}
      </div>
      {players.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-t border-[var(--color-border-soft)] bg-[var(--color-panel2)]/30 px-3 py-1.5">
          <span className="self-center pr-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">Online</span>
          {players.map((p) => (
            <button
              key={p}
              onClick={() => { setCmd(`msg ${p} `); requestAnimationFrame(() => document.getElementById('mc-console-input')?.focus()); }}
              title={`Message ${p}`}
              className="rounded-md border border-[var(--color-border)] bg-[var(--color-panel2)]/60 px-1.5 py-0.5 text-[10.5px] text-[var(--color-muted)] transition-colors hover:border-[var(--color-accent)]/50 hover:text-[var(--color-text)]"
            >
              {p}
            </button>
          ))}
        </div>
      )}
      <QuickCommands disabled={connState !== 'open'} onRun={(c) => {
        if (c.endsWith(' ')) { setCmd(c); }
        else {
          setCmd(c);
          // instant commands send right away
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'command', line: c }));
            setHistory((h) => [c, ...h.filter((x) => x !== c)].slice(0, 100));
            setCmd('');
          }
        }
      }} />
      <div className="flex gap-2 border-t border-[var(--color-border-soft)] bg-[var(--color-panel2)]/50 p-3">
        <span className="mono self-center pl-1 text-[var(--color-accent)]">❯</span>
        <Input
          id="mc-console-input"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={connState === 'open' ? 'Type a command… (↑ history, Ctrl+K palette)' : 'Console not connected'}
          disabled={connState !== 'open'}
          className="mono"
          autoFocus
          list="mc-players"
        />
        <datalist id="mc-players">
          {players.map((p) => <option key={p} value={p} />)}
        </datalist>
        <Button variant="ghost" className="btn-sm" onClick={() => setPaletteOpen(true)} title="Command palette (Ctrl+K)"><IconBolt width={13} height={13} /></Button>
        <Button variant="primary" onClick={send} disabled={connState !== 'open'}>Send</Button>
      </div>

      {paletteOpen && (
        <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/50 pt-[15vh] backdrop-blur-sm" onClick={() => setPaletteOpen(false)}>
          <div
            className="w-[min(560px,90vw)] overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-[var(--color-border-soft)] px-3.5 py-2.5">
              <IconSearch width={14} height={14} className="text-[var(--color-faint)]" />
              <input
                autoFocus
                value={paletteQuery}
                onChange={(e) => { setPaletteQuery(e.target.value); setPaletteIdx(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setPaletteIdx((i) => Math.min(i + 1, paletteItems.length - 1)); }
                  else if (e.key === 'ArrowUp') { e.preventDefault(); setPaletteIdx((i) => Math.max(i - 1, 0)); }
                  else if (e.key === 'Enter' && paletteItems[paletteIdx]) { e.preventDefault(); pickPalette(paletteItems[paletteIdx].cmd); }
                  else if (e.key === 'Escape') setPaletteOpen(false);
                }}
                placeholder="Type a command…"
                className="mono w-full bg-transparent text-[13px] text-[var(--color-text)] outline-none placeholder:text-[var(--color-faint)]"
              />
              <kbd className="rounded border border-[var(--color-border)] px-1.5 py-0.5 text-[10px] text-[var(--color-faint)]">esc</kbd>
            </div>
            <div className="max-h-[300px] overflow-y-auto py-1">
              {paletteItems.length === 0 && (
                <div className="px-4 py-6 text-center text-[12px] text-[var(--color-faint)]">No matching commands</div>
              )}
              {paletteItems.map((c, i) => (
                <button
                  key={c.cmd}
                  onMouseEnter={() => setPaletteIdx(i)}
                  onClick={() => pickPalette(c.cmd)}
                  className={`flex w-full items-center gap-3 px-3.5 py-2 text-left ${i === paletteIdx ? 'bg-[var(--color-accent)]/10' : ''}`}
                >
                  <span className="mono w-[110px] shrink-0 text-[12px] font-medium text-[var(--color-text)]">{c.cmd.trim()}</span>
                  <span className="truncate text-[11.5px] text-[var(--color-muted)]">{c.desc}</span>
                </button>
              ))}
              {players.length > 0 && (
                <div className="border-t border-[var(--color-border-soft)] px-3.5 py-2">
                  <div className="pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">Online players</div>
                  <div className="flex flex-wrap gap-1">
                    {players.map((p) => (
                      <button
                        key={p}
                        onClick={() => pickPalette(`msg ${p} `)}
                        className="rounded-md border border-[var(--color-border)] bg-[var(--color-panel2)]/60 px-1.5 py-0.5 text-[10.5px] text-[var(--color-muted)] hover:border-[var(--color-accent)]/50 hover:text-[var(--color-text)]"
                      >
                        msg {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

// ---- Server properties -----------------------------------------------------

// Well-known server.properties keys rendered with labels and proper inputs.
// Anything else found in the file is shown under "Other" as a plain text field.
const PROP_GROUPS: { title: string; keys: { key: string; label: string; hint?: string; type?: 'bool' | 'number' | 'select' | 'textarea'; options?: string[] }[] }[] = [
  {
    title: 'Server',
    keys: [
      { key: 'motd', label: 'MOTD', hint: 'Server list message. § color codes supported.', type: 'textarea' },
      { key: 'max-players', label: 'Max players', type: 'number' },
      { key: 'online-mode', label: 'Online mode', hint: 'Verify player accounts with Mojang', type: 'bool' },
      { key: 'server-port', label: 'Server port', type: 'number' },
      { key: 'server-ip', label: 'Bind address', hint: 'Leave empty for all interfaces' },
      { key: 'hide-online-players', label: 'Hide player list', hint: 'hide-online-players in server list ping', type: 'bool' },
    ],
  },
  {
    title: 'Gameplay',
    keys: [
      { key: 'gamemode', label: 'Gamemode', type: 'select', options: ['survival', 'creative', 'adventure', 'spectator'] },
      { key: 'difficulty', label: 'Difficulty', type: 'select', options: ['peaceful', 'easy', 'normal', 'hard'] },
      { key: 'hardcore', label: 'Hardcore', type: 'bool' },
      { key: 'force-gamemode', label: 'Force gamemode', hint: 'Ignore per-player gamemode', type: 'bool' },
      { key: 'pvp', label: 'PvP', type: 'bool' },
      { key: 'allow-flight', label: 'Allow flight', type: 'bool' },
      { key: 'spawn-monsters', label: 'Spawn monsters', type: 'bool' },
      { key: 'spawn-animals', label: 'Spawn animals', type: 'bool' },
      { key: 'spawn-npcs', label: 'Spawn NPCs', type: 'bool' },
      { key: 'spawn-protection', label: 'Spawn protection', hint: 'Blocks in radius', type: 'number' },
    ],
  },
  {
    title: 'World',
    keys: [
      { key: 'level-name', label: 'World name' },
      { key: 'level-seed', label: 'World seed' },
      { key: 'level-type', label: 'World type', type: 'select', options: ['minecraft:normal', 'minecraft:flat', 'minecraft:large_biomes', 'minecraft:amplified', 'minecraft:single_biome_surface'] },
      { key: 'generate-structures', label: 'Generate structures', type: 'bool' },
      { key: 'view-distance', label: 'View distance', hint: 'Chunks', type: 'number' },
      { key: 'simulation-distance', label: 'Simulation distance', hint: 'Chunks', type: 'number' },
      { key: 'max-world-size', label: 'Max world size', type: 'number' },
    ],
  },
  {
    title: 'Network',
    keys: [
      { key: 'enable-query', label: 'Enable query', hint: 'GameSpy4 protocol for server lists', type: 'bool' },
      { key: 'query.port', label: 'Query port', type: 'number' },
      { key: 'enable-rcon', label: 'Enable RCON', type: 'bool' },
      { key: 'rcon.port', label: 'RCON port', type: 'number' },
      { key: 'broadcast-rcon-to-ops', label: 'Broadcast RCON to ops', type: 'bool' },
      { key: 'network-compression-threshold', label: 'Compression threshold', hint: 'Bytes, -1 disables', type: 'number' },
    ],
  },
];

const KNOWN_KEYS = new Set(PROP_GROUPS.flatMap((g) => g.keys.map((k) => k.key)));
const PROP_FILE = 'server.properties';

function PropertiesTab({ server }: { server: Server }) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [values, setValues] = useState<Record<string, string>>({});
  const [order, setOrder] = useState<string[]>([]); // keys in file order
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const b64encode = (s: string) => btoa(unescape(encodeURIComponent(s)));
  const b64decode = (s: string) => decodeURIComponent(escape(atob(s)));

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await api.get<{ data: { content: string } }>(
        `/api/v1/servers/${server.id}/files?path=${encodeURIComponent(PROP_FILE)}&read=1`);
      const text = b64decode(r.data.content);
      const v: Record<string, string> = {};
      const ord: string[] = [];
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Za-z0-9_.\-]+)\s*=\s*(.*)$/);
        if (m) { v[m[1]] = m[2].trim(); if (!ord.includes(m[1])) ord.push(m[1]); }
      }
      setValues(v); setOrder(ord); setDirty(false);
    } catch {
      // File missing (fresh server): start empty, user can still create it.
      setValues({}); setOrder([]); setDirty(false);
    } finally { setLoading(false); }
  }, [server.id]);

  useEffect(() => { load(); }, [load]);

  const set = (key: string, val: string) => { setValues((v) => ({ ...v, [key]: val })); setDirty(true); };

  const addCustom = () => {
    const k = newKey.trim();
    if (!k || !/^[A-Za-z0-9_.\-]+$/.test(k)) return;
    setValues((v) => ({ ...v, [k]: newVal }));
    setOrder((o) => (o.includes(k) ? o : [...o, k]));
    setDirty(true); setNewKey(''); setNewVal('');
  };

  const save = async () => {
    setSaving(true); setError('');
    try {
      // Preserve file order for known keys; append new keys at the end.
      const seen = new Set<string>();
      const out: string[] = [];
      for (const k of order) {
        if (k in values) { out.push(`${k}=${values[k]}`); seen.add(k); }
      }
      for (const [k, v] of Object.entries(values)) {
        if (!seen.has(k)) out.push(`${k}=${v}`);
      }
      await api.put(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(PROP_FILE)}`,
        { content: b64encode(out.join('\n') + '\n') });
      setDirty(false);
      toast.success('server.properties saved');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally { setSaving(false); }
  };

  if (loading) return <Card><Loading label="Loading server.properties…" /></Card>;

  const motd = values['motd'] ?? '';
  const otherKeys = order.filter((k) => !KNOWN_KEYS.has(k));
  // keys known in groups but missing from the file still get rendered (empty)
  const missingKnown = PROP_GROUPS.flatMap((g) => g.keys.map((k) => k.key)).filter((k) => !(k in values));

  const renderField = (f: { key: string; label: string; hint?: string; type?: string; options?: string[] }) => {
    const val = values[f.key] ?? '';
    const isMotd = f.key === 'motd';
    return (
      <div key={f.key} className={isMotd ? 'md:col-span-2' : ''}>
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <label className="text-[12px] font-medium text-[var(--color-text)]">{f.label}</label>
          <span className="mono text-[10px] text-[var(--color-faint)]">{f.key}</span>
        </div>
        {f.type === 'bool' ? (
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={val === 'true'} onChange={(e) => set(f.key, e.target.checked ? 'true' : 'false')}
              className="h-4 w-4 accent-[var(--color-accent)]" />
            <span className="text-[12px] text-[var(--color-muted)]">{val === 'true' ? 'enabled' : 'disabled'}</span>
          </label>
        ) : f.type === 'select' ? (
          <Select value={val} onChange={(e) => set(f.key, e.target.value)} className="w-full">
            <option value="">(unset)</option>
            {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
          </Select>
        ) : f.type === 'textarea' ? (
          <Textarea value={val} onChange={(e) => set(f.key, e.target.value)} rows={2} className="w-full" />
        ) : (
          <Input type={f.type === 'number' ? 'number' : 'text'} value={val}
            onChange={(e) => set(f.key, e.target.value)} className="w-full" />
        )}
        {f.hint && !isMotd && <div className="mt-0.5 text-[10.5px] text-[var(--color-faint)]">{f.hint}</div>}
        {isMotd && (
          <div className="mt-2 rounded-lg border border-[var(--color-border-soft)] bg-[#070a0f] p-3">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">Preview</div>
            <div className="text-[15px] font-medium leading-snug text-white">
              {renderConsoleLine(motd || 'A Minecraft Server').map((s, i) =>
                s.cls ? <span key={i} className={s.cls}>{s.text}</span> : <span key={i}>{s.text}</span>)}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <div className="text-[13px] font-semibold text-[var(--color-text)]">server.properties</div>
            <div className="text-[11.5px] text-[var(--color-muted)]">Live server configuration. Changes apply on next restart.</div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="btn-sm" onClick={load} title="Reload"><IconRefresh width={13} height={13} /></Button>
            <Button variant="primary" className="btn-sm" onClick={save} disabled={saving || !dirty}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </div>
        {error && <ErrorBox message={error} />}
        {dirty && <div className="mb-3 rounded-lg border border-[var(--color-warn)]/30 bg-[var(--color-warn)]/10 px-3 py-2 text-[11.5px] text-[var(--color-warn)]">Unsaved changes. Restart the server for them to take effect.</div>}

        {PROP_GROUPS.map((g) => (
          <div key={g.title} className="mb-5 last:mb-0">
            <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">{g.title}</div>
            <div className="grid gap-4 md:grid-cols-2">
              {g.keys.map((f) => {
                if (!(f.key in values) && missingKnown.includes(f.key)) {
                  // render anyway so users can set keys absent from the file
                }
                return renderField(f);
              })}
            </div>
          </div>
        ))}

        {(otherKeys.length > 0 || true) && (
          <div className="mb-5">
            <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">Other properties</div>
            {otherKeys.length === 0 && <div className="mb-2 text-[11.5px] text-[var(--color-faint)]">No custom properties yet.</div>}
            <div className="grid gap-3 md:grid-cols-[220px_1fr_auto]">
              {otherKeys.map((k) => (
                <div key={k} className="contents">
                  <div className="flex items-center">
                    <span className="mono text-[12px] text-[var(--color-text)]">{k}</span>
                    <button onClick={() => {
                      setValues((v) => { const n = { ...v }; delete n[k]; return n; });
                      setOrder((o) => o.filter((x) => x !== k)); setDirty(true);
                    }} className="ml-1.5 text-[var(--color-faint)] hover:text-[var(--color-danger)]" title="Remove property"><IconTrash width={11} height={11} /></button>
                  </div>
                  <Input value={values[k] ?? ''} onChange={(e) => set(k, e.target.value)} className="mono w-full" />
                  <div />
                </div>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="new.property" className="mono w-[220px]" />
              <Input value={newVal} onChange={(e) => setNewVal(e.target.value)} placeholder="value" className="mono flex-1"
                onKeyDown={(e) => { if (e.key === 'Enter') addCustom(); }} />
              <Button variant="default" className="btn-sm" onClick={addCustom} disabled={!newKey.trim()}><IconPlus width={13} height={13} />Add</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

// ---- Files -----------------------------------------------------------------

function FilesTab({ server }: { server: Server }) {
  const [path, setPath] = useState('.');
  const [entries, setEntries] = useState<FSEntry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [uploading, setUploading] = useState(false);
  const [delFile, setDelFile] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const loadDir = useCallback((p: string) => {
    setLoading(true);
    setError('');
    api.get<{ data: { entries: FSEntry[] } }>(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(p)}`)
      .then((r) => { setEntries(r.data.entries); setPath(p); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [server.id]);

  useEffect(() => { loadDir('.'); }, [loadDir]);

  const joinPath = (p: string, name: string) => (p === '.' ? name : `${p}/${name}`);
  const parentOf = (p: string) => {
    if (!p.includes('/')) return '.';
    const parts = p.split('/').slice(0, -1);
    return parts.join('/') || '.';
  };
  const crumbs = path === '.' ? [] : path.split('/');

  const openFile = async (name: string) => {
    const p = joinPath(path, name);
    try {
      const r = await api.get<{ data: { content: string } }>(
        `/api/v1/servers/${server.id}/files?path=${encodeURIComponent(p)}&read=1`);
      setEditing(p);
      setEditContent(atob(r.data.content));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to read file');
    }
  };

  const saveFile = async () => {
    if (!editing) return;
    try {
      const b64 = btoa(unescape(encodeURIComponent(editContent)));
      await api.put(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(editing)}`, { content: b64 });
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save');
    }
  };

  const deleteEntry = (name: string) => {
    setDelFile(joinPath(path, name));
  };

  const doDeleteFile = async () => {
    if (!delFile) return;
    try {
      await api.del(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(delFile)}`);
      setDelFile(null);
      loadDir(path);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  const createFolder = async () => {
    if (!newFolder.trim()) return;
    try {
      await api.post(`/api/v1/servers/${server.id}/files/mkdir?path=${encodeURIComponent(joinPath(path, newFolder.trim()))}`);
      setNewFolder('');
      loadDir(path);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create folder');
    }
  };

  const uploadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    setError('');
    try {
      const buf = await f.arrayBuffer();
      let bin = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const b64 = btoa(unescape(encodeURIComponent(bin)));
      await api.put(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(joinPath(path, f.name))}`, { content: b64 });
      loadDir(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const download = (name: string) => {
    const p = joinPath(path, name);
    window.open(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(p)}&download=1`, '_blank');
  };

  if (editing !== null) {
    return (
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-3">
          <span className="mono flex items-center gap-2 text-sm"><IconEdit width={14} height={14} className="text-[var(--color-accent)]" />{editing}</span>
          <div className="flex gap-2">
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="primary" onClick={saveFile}>Save</Button>
          </div>
        </div>
        <Textarea value={editContent} onChange={(e) => setEditContent(e.target.value)}
          className="h-[540px] resize-none rounded-none border-0 text-[13px]" spellCheck={false} />
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 px-4 py-3">
        <Button variant="ghost" className="btn-sm" onClick={() => loadDir(parentOf(path))} disabled={path === '.'}>
          ↑ Up
        </Button>
        {/* Breadcrumb */}
        <nav className="mono flex items-center gap-1 text-sm">
          <button onClick={() => loadDir('.')} className={`hover:text-[var(--color-accent)] ${path === '.' ? 'text-[var(--color-text)]' : 'text-[var(--color-muted)]'}`}>root</button>
          {crumbs.map((c, i) => {
            const p = crumbs.slice(0, i + 1).join('/');
            return (
              <span key={p} className="flex items-center gap-1">
                <IconChevronRight width={12} height={12} className="text-[var(--color-faint)]" />
                <button onClick={() => loadDir(p)} className="hover:text-[var(--color-accent)]">{c}</button>
              </span>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Input placeholder="new folder" value={newFolder} onChange={(e) => setNewFolder(e.target.value)}
            className="w-36" onKeyDown={(e) => e.key === 'Enter' && createFolder()} />
          <Button className="btn-sm" onClick={createFolder}><IconPlus width={13} height={13} /> Folder</Button>
          <Button className="btn-sm" onClick={() => fileInput.current?.click()} disabled={uploading}>
            <IconUpload width={13} height={13} /> {uploading ? 'Uploading…' : 'Upload'}
          </Button>
          <input ref={fileInput} type="file" className="hidden" onChange={uploadFile} />
        </div>
      </div>

      {error && <div className="px-4 pt-3"><ErrorBox message={error} /></div>}
      {loading ? <div className="p-6"><Loading /></div> : (
        <table className="w-full text-sm">
          <tbody>
            {[...entries].sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name)).map((e) => (
              <tr key={e.name} className="border-b border-[var(--color-border-soft)]/60 transition-colors hover:bg-[var(--color-panel2)]/50">
                <td className="td w-full">
                  {e.is_dir ? (
                    <button className="flex items-center gap-2.5 text-[var(--color-accent-bright)] hover:underline"
                      onClick={() => loadDir(joinPath(path, e.name))}>
                      <IconFolder width={16} height={16} className="text-[var(--color-warn)]" />
                      <span>{e.name}/</span>
                    </button>
                  ) : (
                    <button className="flex items-center gap-2.5 hover:text-[var(--color-accent-bright)]"
                      onClick={() => openFile(e.name)}>
                      <IconFile width={16} height={16} className="text-[var(--color-faint)]" />
                      <span>{e.name}</span>
                    </button>
                  )}
                </td>
                <td className="td w-28 text-right text-xs text-[var(--color-muted)]">
                  {e.is_dir ? '·' : formatSize(e.size)}
                </td>
                <td className="td w-24 text-right text-xs text-[var(--color-faint)]">
                  {e.is_dir ? '' : new Date(e.modified * 1000).toLocaleDateString()}
                </td>
                <td className="td w-44">
                  <div className="flex justify-end gap-1">
                    {!e.is_dir && <Button variant="ghost" className="btn-sm" onClick={() => download(e.name)} title="Download"><IconDownload width={13} height={13} /></Button>}
                    {!e.is_dir && <Button variant="ghost" className="btn-sm" onClick={() => openFile(e.name)} title="Edit"><IconEdit width={13} height={13} /></Button>}
                    <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" onClick={() => deleteEntry(e.name)} title="Delete"><IconTrash width={13} height={13} /></Button>
                  </div>
                </td>
              </tr>
            ))}
            {entries.length === 0 && (
              <tr><td className="px-4 py-10 text-center text-[var(--color-faint)]">This directory is empty</td></tr>
            )}
          </tbody>
        </table>
      )}
      <ConfirmDialog
        open={!!delFile}
        onClose={() => setDelFile(null)}
        onConfirm={doDeleteFile}
        title={`Delete ${delFile ?? ''}?`}
        confirmText="Delete"
      >
        The file or folder is removed permanently from the server.
      </ConfirmDialog>
    </Card>
  );
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

// ---- Backups ---------------------------------------------------------------

function BackupsTab({ server }: { server: Server }) {
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [worldOnly, setWorldOnly] = useState(false);
  const [confirmBk, setConfirmBk] = useState<{ action: 'restore' | 'delete'; b: Backup } | null>(null);
  const toast = useToast();

  const load = useCallback(() => {
    api.get<{ data: Backup[] }>(`/api/v1/servers/${server.id}/backups`)
      .then((r) => setBackups(r.data))
      .catch((e) => setError(e.message));
  }, [server.id]);

  useEffect(load, [load]);
  useEffect(() => {
    if (!backups?.some((b) => b.status === 'creating' || b.status === 'restoring')) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [backups, load]);

  const create = async () => {
    setBusy('create');
    try {
      await api.post(`/api/v1/servers/${server.id}/backups`, worldOnly ? { world_only: true } : {});
      toast.success('Backup creation started');
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Backup failed');
    } finally {
      setBusy('');
    }
  };

  const restore = async () => {
    const b = confirmBk?.b;
    if (!b) return;
    setBusy(b.id);
    try {
      await api.post(`/api/v1/backups/${b.id}/restore`);
      toast.success(`Restoring "${b.name}"…`);
      setConfirmBk(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Restore failed');
    } finally {
      setBusy('');
    }
  };

  const remove = async () => {
    const b = confirmBk?.b;
    if (!b) return;
    try {
      await api.del(`/api/v1/backups/${b.id}`);
      toast.success(`Backup "${b.name}" deleted`);
      setConfirmBk(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  if (!backups) return <Loading />;

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 px-4 py-3">
        <span className="text-sm font-medium">Backups</span>
        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--color-muted)]" title="Only world folders, skips configs/plugins">
            <input type="checkbox" checked={worldOnly} onChange={(e) => setWorldOnly(e.target.checked)} className="accent-[var(--color-accent)]" />
            World only
          </label>
          <Button variant="primary" className="btn-sm" onClick={create} disabled={!!busy}>
            {busy === 'create' ? 'Creating…' : 'Create backup'}
          </Button>
        </div>
      </div>
      {error && <div className="px-4 pt-3"><ErrorBox message={error} /></div>}
      {backups.length === 0 ? (
        <Empty title="No backups" hint="Create a backup to snapshot the server's files" />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="th">Name</th><th className="th">Status</th><th className="th">Size</th>
              <th className="th">Created</th><th className="th"></th>
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.id} className="hover:bg-[var(--color-panel2)]/50">
                <td className="td font-medium">{b.name}</td>
                <td className="td"><Badge tone={statusTone(b.status)}>{b.status}</Badge></td>
                <td className="td text-[var(--color-muted)]">{b.size_bytes ? formatSize(b.size_bytes) : '·'}</td>
                <td className="td text-[var(--color-muted)]">{new Date(b.created_at).toLocaleString()}</td>
                <td className="td">
                  <div className="flex justify-end gap-1">
                    {b.status === 'ready' && (
                      <Button variant="ghost" className="btn-sm" disabled={!!busy} onClick={() => setConfirmBk({ action: 'restore', b })}>Restore</Button>
                    )}
                    <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" onClick={() => setConfirmBk({ action: 'delete', b })}><IconTrash width={13} height={13} /></Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ConfirmDialog
        open={!!confirmBk}
        onClose={() => setConfirmBk(null)}
        onConfirm={confirmBk?.action === 'restore' ? restore : remove}
        title={confirmBk?.action === 'restore' ? `Restore "${confirmBk.b.name}"?` : `Delete "${confirmBk?.b.name ?? ''}"?`}
        confirmText={confirmBk?.action === 'restore' ? 'Restore backup' : 'Delete backup'}
        busy={!!busy}
        danger={confirmBk?.action !== 'restore'}
      >
        {confirmBk?.action === 'restore'
          ? 'Current server files will be overwritten by this backup.'
          : 'The backup archive is removed permanently.'}
      </ConfirmDialog>
    </Card>
  );
}

// ---- Settings --------------------------------------------------------------

function SettingsTab({ server, onSaved }: { server: Server; onSaved: () => void }) {
  const [name, setName] = useState(server.name);
  const toast = useToast();
  const [description, setDescription] = useState(server.description);
  const [memory, setMemory] = useState(String(server.memory_mb));
  const [memoryMin, setMemoryMin] = useState(server.memory_min_mb ? String(server.memory_min_mb) : '');
  const [envText, setEnvText] = useState(JSON.stringify(server.env ?? {}, null, 2));
  const [network, setNetwork] = useState(server.network ?? '');
  const [backupInterval, setBackupInterval] = useState(String(server.backup_interval_min ?? 0));
  const [backupKeep, setBackupKeep] = useState(String(server.backup_keep ?? 0));
  const [backupWorldOnly, setBackupWorldOnly] = useState(server.backup_world_only ?? false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      let env: Record<string, string> | undefined;
      try { env = JSON.parse(envText); } catch { throw new Error('Environment must be valid JSON'); }
      const memMB = parseInt(memory, 10);
      const memMinMB = memoryMin.trim() ? parseInt(memoryMin, 10) : 0;
      await api.patch(`/api/v1/servers/${server.id}`, {
        name, description, memory_mb: memMB, memory_min_mb: memMinMB, env,
        network: network.trim(), backup_interval_min: parseInt(backupInterval, 10) || 0,
        backup_keep: parseInt(backupKeep, 10) || 0, backup_world_only: backupWorldOnly,
      });
      setMsg({ ok: true, text: 'Saved' });
      toast.success('Server settings saved');
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Save failed' });
      toast.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <h3 className="mb-4 text-sm font-semibold">General</h3>
        <form onSubmit={save} className="space-y-3.5">
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
          <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Memory max (MB)" hint="Hard limit, applied on next start">
              <Input type="number" value={memory} onChange={(e) => setMemory(e.target.value)} min={128} max={65536} />
            </Field>
            <Field label="Memory min (MB)" hint="Reserved amount, 0 = none">
              <Input type="number" value={memoryMin} onChange={(e) => setMemoryMin(e.target.value)} min={0} max={65536} placeholder="0" />
            </Field>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
            {msg && (msg.ok ? <SuccessBox message={msg.text} /> : <ErrorBox message={msg.text} />)}
          </div>
        </form>
      </Card>

      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">Environment variables</h3>
        <p className="mb-3 text-xs text-[var(--color-faint)]">JSON object passed to the server process. Changes apply on next start.</p>
        <Textarea value={envText} onChange={(e) => setEnvText(e.target.value)} className="h-56 text-[12.5px]" spellCheck={false} />
        <div className="mt-3 flex items-center gap-2 text-xs text-[var(--color-faint)]">
          <IconClock width={13} height={13} /> Restart the server for env changes to take effect.
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">Network</h3>
        <p className="mb-3 text-xs text-[var(--color-faint)]">Group servers into a network (e.g. a Velocity/BungeeCord proxy plus its backends). Shown on the Networks page.</p>
        <Field label="Network name">
          <Input value={network} onChange={(e) => setNetwork(e.target.value)} placeholder="e.g. survival-net" />
        </Field>
      </Card>

      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">Scheduled backups</h3>
        <p className="mb-3 text-xs text-[var(--color-faint)]">Automatic backups run while the server exists. Retention deletes the oldest backups beyond the keep count.</p>
        <div className="space-y-3">
          <Field label="Interval" hint="How often automatic backups run">
            <Select value={backupInterval} onChange={(e) => setBackupInterval(e.target.value)} className="w-full">
              <option value="0">Off</option>
              <option value="60">Every hour</option>
              <option value="360">Every 6 hours</option>
              <option value="720">Every 12 hours</option>
              <option value="1440">Daily</option>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Keep backups" hint="0 = keep all">
              <Input type="number" value={backupKeep} onChange={(e) => setBackupKeep(e.target.value)} min={0} max={365} placeholder="0" />
            </Field>
            <Field label="Backup contents">
              <label className="flex cursor-pointer items-center gap-2 pt-1.5">
                <input type="checkbox" checked={backupWorldOnly} onChange={(e) => setBackupWorldOnly(e.target.checked)}
                  className="h-4 w-4 accent-[var(--color-accent)]" />
                <span className="text-[12px] text-[var(--color-muted)]">World folders only</span>
              </label>
            </Field>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ---- Players (ops / whitelist) ------------------------------------------------

interface PlayerEntry { uuid: string; name: string; level?: number }

function PlayersTab({ server }: { server: Server }) {
  const toast = useToast();
  const [ops, setOps] = useState<PlayerEntry[] | null>(null);
  const [wl, setWl] = useState<PlayerEntry[] | null>(null);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState<Record<string, string>>({ ops: '', whitelist: '' });
  const [newLevel, setNewLevel] = useState<Record<string, string>>({ ops: '4', whitelist: '4' });
  const [busy, setBusy] = useState('');
  const [delPlayer, setDelPlayer] = useState<{ kind: 'ops' | 'whitelist'; p: PlayerEntry } | null>(null);

  const b64encode = (s: string) => btoa(unescape(encodeURIComponent(s)));
  const b64decode = (s: string) => decodeURIComponent(escape(atob(s)));

  const readJson = async (file: string): Promise<PlayerEntry[]> => {
    try {
      const r = await api.get<{ data: { content: string } }>(
        `/api/v1/servers/${server.id}/files?path=${encodeURIComponent(file)}&read=1`);
      const parsed = JSON.parse(b64decode(r.data.content));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const writeJson = async (file: string, data: PlayerEntry[]) => {
    await api.put(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(file)}`,
      { content: b64encode(JSON.stringify(data, null, 2) + '\n') });
  };

  const load = useCallback(async () => {
    setError('');
    try {
      const [o, w] = await Promise.all([readJson('ops.json'), readJson('whitelist.json')]);
      setOps(o); setWl(w);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load player lists');
    }
  }, [server.id]);

  useEffect(() => { load(); }, [load]);

  const add = async (kind: 'ops' | 'whitelist') => {
    const name = (newName[kind] ?? '').trim();
    if (!name) return;
    setBusy(kind);
    setError('');
    try {
      const lu = await api.get<{ data: { uuid: string; name: string; online: boolean } }>(
        `/api/v1/lookup/player?name=${encodeURIComponent(name)}`);
      const entry: PlayerEntry = { uuid: lu.data.uuid, name: lu.data.name };
      if (kind === 'ops') entry.level = parseInt(newLevel[kind] ?? '4', 10);
      const file = kind === 'ops' ? 'ops.json' : 'whitelist.json';
      const list = kind === 'ops' ? [...(ops ?? []), entry] : [...(wl ?? []), entry];
      await writeJson(file, list);
      if (kind === 'ops') setOps(list); else setWl(list);
      setNewName((n) => ({ ...n, [kind]: '' }));
      toast.success(`${lu.data.name} added to ${kind === 'ops' ? 'operators' : 'whitelist'}${lu.data.online ? '' : ' (offline-mode UUID)'}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add player');
    } finally {
      setBusy('');
    }
  };

  const remove = async () => {
    if (!delPlayer) return;
    const { kind, p } = delPlayer;
    const file = kind === 'ops' ? 'ops.json' : 'whitelist.json';
    const list = (kind === 'ops' ? ops ?? [] : wl ?? []).filter((x) => x.uuid !== p.uuid);
    try {
      await writeJson(file, list);
      if (kind === 'ops') setOps(list); else setWl(list);
      toast.success(`${p.name} removed`);
      setDelPlayer(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Remove failed');
    }
  };

  if (error && ops === null) return <ErrorBox message={error} />;
  if (ops === null || wl === null) return <Loading />;

  const section = (kind: 'ops' | 'whitelist', title: string, hint: string, list: PlayerEntry[]) => (
    <Card className="p-5">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-sm font-semibold">{title}</h3>
        <Badge tone="muted">{list.length}</Badge>
      </div>
      <p className="mb-4 text-xs text-[var(--color-faint)]">{hint}</p>

      <div className="mb-4 flex gap-2">
        <Input
          placeholder="Minecraft username"
          value={newName[kind]}
          onChange={(e) => setNewName((n) => ({ ...n, [kind]: e.target.value }))}
          onKeyDown={(e) => { if (e.key === 'Enter') add(kind); }}
        />
        {kind === 'ops' && (
          <Select value={newLevel[kind]} onChange={(e) => setNewLevel((n) => ({ ...n, [kind]: e.target.value }))} className="w-24">
            <option value="1">Level 1</option>
            <option value="2">Level 2</option>
            <option value="3">Level 3</option>
            <option value="4">Level 4 (op)</option>
          </Select>
        )}
        <Button variant="primary" className="btn-sm shrink-0" disabled={busy === kind || !newName[kind]?.trim()} onClick={() => add(kind)}>
          {busy === kind ? '…' : 'Add'}
        </Button>
      </div>

      {list.length === 0 ? (
        <p className="rounded-lg bg-[var(--color-panel2)]/50 px-3 py-4 text-center text-xs text-[var(--color-faint)]">None</p>
      ) : (
        <ul className="divide-y divide-[var(--color-border-soft)]">
          {list.map((p) => (
            <li key={p.uuid} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{p.name}</div>
                <div className="mono truncate text-[11px] text-[var(--color-faint)]">{p.uuid}</div>
              </div>
              {kind === 'ops' && p.level !== undefined && (
                <Badge tone={p.level >= 4 ? 'accent' : 'muted'}>Lv {p.level}</Badge>
              )}
              <button onClick={() => setDelPlayer({ kind, p })} title="Remove"
                className="rounded-md p-1.5 text-[var(--color-muted)] hover:bg-[rgba(248,81,73,0.1)] hover:text-[var(--color-danger)]">
                <IconTrash width={14} height={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );

  return (
    <div>
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <div className="mb-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel2)]/50 px-4 py-3 text-xs text-[var(--color-muted)]">
        Player lists are read from and written to <span className="mono">ops.json</span> and{' '}
        <span className="mono">whitelist.json</span> in the server directory. UUIDs are resolved via the
        Mojang API, with an offline-mode fallback for players who never joined online mode. Changes apply on the
        next server restart (or immediately via console commands).
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {section('ops', 'Operators', 'Players with elevated permissions (ops.json)', ops)}
        {section('whitelist', 'Whitelist', 'Players allowed to join when whitelist is enabled (whitelist.json)', wl)}
      </div>
      <ConfirmDialog
        open={!!delPlayer}
        onClose={() => setDelPlayer(null)}
        onConfirm={remove}
        title={`Remove ${delPlayer?.p.name ?? 'player'}?`}
        confirmText="Remove"
        danger={false}
      >
        {delPlayer?.kind === 'ops' ? 'They lose operator permissions on the next restart.' : 'They can no longer join when the whitelist is enabled.'}
      </ConfirmDialog>
    </div>
  );
}
