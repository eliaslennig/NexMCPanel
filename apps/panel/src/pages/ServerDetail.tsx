import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, wsUrl } from '../api/client';
import {
  Badge, Button, Card, CheckBox, ConfirmDialog, Empty, ErrorBox, Field, Input, Loading, Modal,
  PageHeader, Progress, Select, Sparkline, SuccessBox, Tabs, Textarea, statusTone,
} from '../components/ui';
import {
  IconBolt, IconCheck, IconChevronRight, IconClock, IconConsole, IconCopy, IconCpu,
  IconDisk, IconDownload, IconEdit, IconFile, IconFolder, IconGamepad, IconMemory, IconNetwork, IconPlay, IconPlus,
  IconPackage, IconRefresh, IconSearch, IconServer, IconSettings, IconSliders, IconStop, IconTrash, IconUpload, IconUsers,
} from '../components/icons';
import { GameIcon } from '../components/GameIcon';
import PluginBrowser from '../components/PluginBrowser';
import { useToast } from '../components/Toast';
import { fmtDateTime, fmtDate, fmtTime } from '../lib/dates';
import { useRefreshTick } from '../lib/refresh';

interface Server {
  id: string; name: string; game: string; version: string; status: string;
  memory_mb: number; memory_min_mb?: number; cpu_percent: number; disk_mb: number; ports: number[];
  node_id?: string; description: string; env: Record<string, string>;
  network?: string; backup_interval_min?: number; backup_keep?: number; backup_world_only?: boolean;
  auto_restart?: boolean; auto_restart_interval_min?: number; auto_restart_warn_min?: number;
  webhook_url?: string; plugins_auto_update?: boolean;
  created_at: string; started_at?: string; stopped_at?: string;
}
interface Backup { id: string; name: string; status: string; size_bytes?: number; created_at: string; }
interface FSEntry { name: string; is_dir: boolean; size: number; modified: number; }
interface ServerStats {
  status?: string; container_id?: string;
  stats?: { server_id: string; status: string; cpu_percent: number; memory_bytes: number; memory_used_bytes: number; disk_used_bytes?: number };
  history?: { ts: number; cpu_percent: number; memory_used_bytes: number }[];
}

const TABS = [
  { id: 'overview', key: 'detail.tabOverview', icon: <IconServer width={14} height={14} /> },
  { id: 'console', key: 'detail.tabConsole', icon: <IconConsole width={14} height={14} /> },
  { id: 'players', key: 'detail.tabPlayers', icon: <IconUsers width={14} height={14} /> },
  { id: 'plugins', key: 'detail.tabPlugins', icon: <IconPackage width={14} height={14} /> },
  { id: 'properties', key: 'detail.tabProperties', icon: <IconSliders width={14} height={14} /> },
  { id: 'files', key: 'detail.tabFiles', icon: <IconFolder width={14} height={14} /> },
  { id: 'backups', key: 'detail.tabBackups', icon: <IconDownload width={14} height={14} /> },
  { id: 'settings', key: 'detail.tabSettings', icon: <IconSettings width={14} height={14} /> },
] as const;

export default function ServerDetail() {
  const { t } = useTranslation();
  const { id, tab: tabParam } = useParams<{ id: string; tab?: string }>();
  const splat = useParams()['*'] as string | undefined;
  const navigate = useNavigate();
  const [server, setServer] = useState<Server | null>(null);
  const [error, setError] = useState('');
  // Tabs are URL-addressable: /servers/:id/<tab>, files deep-links to
  // /servers/:id/files/<sub/path>.
  const tabIds: readonly string[] = TABS.map((tb) => tb.id);
  const tab = (splat !== undefined ? 'files'
    : tabParam && tabIds.includes(tabParam) ? tabParam : 'overview') as (typeof TABS)[number]['id'];
  const setTab = (tb: string) => {
    navigate(tb === 'files' ? `/servers/${id}/files` : `/servers/${id}/${tb}`);
  };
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
  // Subtle background refresh: fast while a job is transitioning, slower
  // otherwise, so status/crashes/uptime stay live without a manual reload.
  useEffect(() => {
    const ms = server && ['installing', 'starting', 'stopping'].includes(server.status) ? 2000 : 3000;
    const t = setInterval(load, ms);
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
      toast.success(t('detail.actionSent', { action: name }));
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.actionFailed'));
    } finally {
      setActionBusy('');
    }
  };

  const doDelete = async () => {
    setActionBusy('delete');
    try {
      await api.del(`/api/v1/servers/${id}?confirm=${encodeURIComponent(server!.name)}`);
      toast.success(t('detail.deletedToast', { name: server!.name }));
      window.location.href = '/servers';
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.deleteFailed'));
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
          {canStart && <Button variant="success" className="btn-sm" disabled={!!actionBusy} onClick={() => action('start')}><IconPlay width={13} height={13} />{t('common.start')}</Button>}
          {canStop && <Button className="btn-sm" disabled={!!actionBusy} onClick={() => action('stop')}><IconStop width={13} height={13} />{t('common.stop')}</Button>}
          {canRestart && <Button className="btn-sm" disabled={!!actionBusy} onClick={() => action('restart')}><IconRefresh width={13} height={13} />{t('common.restart')}</Button>}
          {canKill && <Button variant="danger" className="btn-sm" disabled={!!actionBusy} onClick={() => action('kill')}>{t('common.kill')}</Button>}
          {canDelete && <Button variant="danger" className="btn-sm" disabled={!!actionBusy} onClick={() => setConfirmDelete(true)}><IconTrash width={13} height={13} />{t('common.delete')}</Button>}
        </div>
      </div>

      {jobProgress !== null && (
        <Card className="mb-5 flex items-center gap-4 p-4">
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--color-muted)]">{server.status === 'installing' ? t('common.installing') : `${server.status}…`}</span>
              <span className="mono text-[var(--color-faint)]">{jobProgress}%</span>
            </div>
            <Progress value={jobProgress} />
          </div>
        </Card>
      )}

      <Tabs tabs={TABS.map((tb) => ({
        ...tb,
        label: tb.id === 'plugins'
          ? (['fabric', 'forge', 'neoforge', 'quilt'].includes(server.game) ? t('detail.tabMods') : t('detail.tabPluginsLabel'))
          : t(tb.key),
      }))} active={tab} onChange={setTab} />

      {tab === 'overview' && <OverviewTab server={server} />}
      {tab === 'console' && <ConsoleTab server={server} />}
      {tab === 'players' && <PlayersTab server={server} />}
      {tab === 'plugins' && <PluginBrowser server={server} />}
      {tab === 'properties' && <PropertiesTab server={server} />}
      {tab === 'files' && (
        <FilesTab
          key={splat ?? 'root'}
          server={server}
          initialPath={splat || '.'}
          onNavigate={(p) => {
            const enc = p === '.' ? '' : '/' + p.split('/').map(encodeURIComponent).join('/');
            navigate(`/servers/${id}/files${enc}`, { replace: true });
          }}
        />
      )}
      {tab === 'backups' && <BackupsTab server={server} />}
      {tab === 'settings' && <SettingsTab server={server} onSaved={load} />}

      <Modal
        open={confirmDelete} onClose={() => setConfirmDelete(false)}
        title={t('detail.deleteTitle')}
        subtitle={t('common.cannotBeUndone')}
        icon={<IconTrash width={17} height={17} />}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" disabled={!!actionBusy} onClick={doDelete}>
              {actionBusy === 'delete' ? t('common.deleting') : t('detail.deletePermanently')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--color-muted)]">
          {t('detail.deleteBody')} <span className="font-semibold text-[var(--color-text)]">{server.name}</span> {t('detail.deleteBody2')}
        </p>
      </Modal>
    </div>
  );
}

// ---- Overview ---------------------------------------------------------------

function OverviewTab({ server }: { server: Server }) {
  const { t } = useTranslation();
  const [stats, setStats] = useState<ServerStats | null>(null);

  useEffect(() => {
    let dead = false;
    const poll = () => {
      api.get<ServerStats>(`/api/v1/servers/${server.id}/stats`)
        .then((r) => { if (!dead) setStats(r); })
        .catch(() => {});
    };
    poll();
    const t = setInterval(poll, 2000);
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

  const uptime = <Uptime since={server.started_at} />;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {/* Live resource gauges */}
      <Card className="p-5 lg:col-span-2">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold">{t('detail.resourceUsage')}</h3>
          <Badge tone={statusTone(stats?.status ?? server.status)}>{stats?.status ?? server.status}</Badge>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Gauge icon={<IconCpu width={16} height={16} />} label="CPU" value={cpuPct} display={`${cpuPct.toFixed(1)}%`} />
          <Gauge icon={<IconMemory width={16} height={16} />} label={t('common.memory')} value={memPct}
            display={`${memUsedMB.toFixed(0)} / ${memLimitMB} MB`} />
        </div>
        {cpuHist.length > 1 && (
          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-[var(--color-panel2)]/60 p-2.5">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">{t('detail.cpuHistory')}</div>
              <div className="h-10"><Sparkline values={cpuHist} color="var(--color-accent)" height={40} /></div>
            </div>
            <div className="rounded-lg bg-[var(--color-panel2)]/60 p-2.5">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">{t('detail.memHistory')}</div>
              <div className="h-10"><Sparkline values={memHist} color="var(--color-purple)" height={40} /></div>
            </div>
          </div>
        )}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat label={t('detail.uptime')} value={uptime} />
          <MiniStat label={t('common.ports')} value={server.ports?.join(', ') || '·'} mono />
          <MiniStat label={t('detail.diskUsed')} value={st?.disk_used_bytes ? formatSize(st.disk_used_bytes) : '·'} />
          <MiniStat label={t('detail.cpuLimit')} value={`${server.cpu_percent}%`} />
        </div>
        {!st && (
          <p className="mt-4 text-xs text-[var(--color-faint)]">
            {server.status === 'running' ? t('detail.waitingMetrics') : t('detail.startForMetrics')}
          </p>
        )}
      </Card>

      {/* Details */}
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold">{t('common.details')}</h3>
        <dl className="space-y-2.5 text-sm">
          <DetailRow label={t('common.game')} value={`${server.game} · v${server.version}`} />
          <DetailRow label={t('common.node')} value={server.node_id ? server.node_id.slice(0, 8) + '…' : '·'} />
          <DetailRow label={t('common.created')} value={fmtDateTime(server.created_at)} />
          {server.started_at && <DetailRow label={t('detail.lastStart')} value={fmtDateTime(server.started_at)} />}
          {server.stopped_at && <DetailRow label={t('detail.lastStop')} value={fmtDateTime(server.stopped_at)} />}
        </dl>
        {Object.keys(server.env ?? {}).length > 0 && (
          <>
            <h4 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wider text-[var(--color-faint)]">{t('detail.environment')}</h4>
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

function MiniStat({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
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

// Uptime ticks every second independently of the 3s stats poll.
function Uptime({ since }: { since?: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <>{since ? fmtDuration(now - new Date(since).getTime()) : '·'}</>;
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
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap gap-1 border-t border-[var(--color-border-soft)] bg-[var(--color-panel2)]/30 px-3 py-1.5">
      <span className="self-center pr-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">{t('detail.quick')}</span>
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
const PALETTE_COMMANDS = [
  'say ', 'tellraw ', 'msg ', 'op ', 'deop ', 'kick ', 'ban ', 'pardon ',
  'whitelist ', 'gamemode ', 'difficulty ', 'time set ', 'weather ', 'tp ',
  'give ', 'enchant ', 'effect ', 'execute ',
  'save-all', 'save-off', 'save-on', 'list', 'stop',
];

// Tracks "<name> joined the game" / "left the game" / "lost connection".
// Classify a console line for the filter chips: errors/warnings, player
// chat & join/leave messages, or everything else (server output).
function classifyLine(line: string): 'errors' | 'chat' | 'server' {
  if (/error|warn|exception|caused by|failed/i.test(line)) return 'errors';
  if (/<[A-Za-z0-9_]{3,16}>/.test(line) || /\b[A-Za-z0-9_]{3,16} (?:joined|left) the game/.test(line)) return 'chat';
  return 'server';
}

const JOIN_RE = /([A-Za-z0-9_]{3,16}) joined the game/;
const LEAVE_RE = /([A-Za-z0-9_]{3,16}) (?:left the game|lost connection)/;

function ConsoleTab({ server }: { server: Server }) {
  const { t } = useTranslation();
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
  const [lineFilter, setLineFilter] = useState<'all' | 'errors' | 'chat' | 'server'>('all');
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
            const next = [...prev, { ts: fmtTime(new Date()), line: msg.line }];
            return next.length > 3000 ? next.slice(-3000) : next;
          });
          const jm = msg.line.match(JOIN_RE);
          if (jm) setPlayers((p) => (p.includes(jm[1]) ? p : [...p, jm[1]]));
          const lm = msg.line.match(LEAVE_RE);
          if (lm) setPlayers((p) => p.filter((n) => n !== lm[1]));
        } else if (msg.type === 'error') {
          setLines((prev) => [...prev, { ts: fmtTime(new Date()), line: `[error] ${msg.message}` }]);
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

  // Fresh boot (install/start/restart): drop buffered lines so the console
  // shows only the new run, matching the hub-side history reset.
  useEffect(() => {
    if (server.status === 'installing' || server.status === 'starting') {
      setLines([]);
      setPlayers([]);
    }
  }, [server.status]);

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

  const paletteItems = PALETTE_COMMANDS.filter((cmd) =>
    cmd.toLowerCase().includes(paletteQuery.toLowerCase()) ||
    t(`detail.palette.${cmd.trim().replace(/ /g, '_')}`, '').toLowerCase().includes(paletteQuery.toLowerCase())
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

  const visibleLines = lineFilter === 'all' ? lines : lines.filter((l) => classifyLine(l.line) === lineFilter);

  const copyAll = async () => {
    try { await navigator.clipboard.writeText(lines.map((l) => `[${l.ts}] ${l.line}`).join('\n')); } catch { /* noop */ }
  };

  const stateColor = { connecting: 'warn', open: 'ok', closed: 'muted', error: 'danger' } as const;

  // Server not running: don't replay stale console history — say so instead.
  if (!['running', 'starting'].includes(server.status)) {
    return (
      <Card className="flex h-[640px] flex-col items-center justify-center gap-3 p-8 text-center">
        <IconStop width={30} height={30} className="text-[var(--color-faint)]" />
        <div className="text-sm font-semibold">{t('detail.serverOffline')}</div>
        <div className="max-w-xs text-xs leading-relaxed text-[var(--color-faint)]">{t('detail.serverOfflineHint')}</div>
        <Badge tone={statusTone(server.status)}>{server.status}</Badge>
      </Card>
    );
  }

  return (
    <Card className="flex h-[640px] flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/50 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className={`h-2 w-2 rounded-full ${connState === 'open' ? 'bg-[var(--color-ok)] pulse-dot' : 'bg-[var(--color-warn)]'}`} />
          <span className="text-xs font-medium text-[var(--color-muted)]">{connState === 'open' ? t('detail.consoleConnected') : t('detail.consoleState', { state: connState })}</span>
          {lines.length > 0 && <span className="text-[11px] text-[var(--color-faint)]">{t('detail.linesCount', { count: lines.length })}</span>}
          {players.length > 0 && (
            <span className="flex items-center gap-1 text-[11px] text-[var(--color-ok)]" title={t('detail.onlinePlayersHint')}>
              <IconUsers width={11} height={11} />{players.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <div className="mr-1 flex items-center gap-0.5">
            {(['all', 'errors', 'chat', 'server'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setLineFilter(f)}
                className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-colors ${lineFilter === f ? 'bg-[var(--color-panel3)] text-[var(--color-text)]' : 'text-[var(--color-faint)] hover:text-[var(--color-muted)]'}`}
              >
                {t(`detail.filter.${f}`)}
              </button>
            ))}
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--color-muted)]">
            <CheckBox checked={autoScroll} onChange={setAutoScroll} small />
            Auto-scroll
          </label>
          <Button variant="ghost" className="btn-sm" onClick={copyAll} title={t('detail.copyOutput')}><IconCopy width={13} height={13} /></Button>
          <Button variant="ghost" className="btn-sm" onClick={() => setLines([])} title={t('common.clear')}><IconTrash width={13} height={13} /></Button>
        </div>
      </div>
      <div ref={scrollRef} onScroll={(e) => {
        const el = e.currentTarget;
        setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
      }}
        className="mono flex-1 overflow-y-auto bg-[#070a0f] p-4 text-[12.5px] leading-[1.6]">
        {visibleLines.length === 0 && (
          <div className="flex h-full items-center justify-center text-[var(--color-faint)]">
            {connState === 'open' ? (lines.length === 0 ? t('detail.waitingOutput') : t('detail.noLinesMatchFilter')) : t('detail.connecting')}
          </div>
        )}
        {visibleLines.map((l, i) => (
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
          <span className="self-center pr-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">{t('detail.online')}</span>
          {players.map((p) => (
            <button
              key={p}
              onClick={() => { setCmd(`msg ${p} `); requestAnimationFrame(() => document.getElementById('mc-console-input')?.focus()); }}
              title={t('detail.messagePlayer', { name: p })}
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
          placeholder={connState === 'open' ? t('detail.commandPlaceholder') : t('detail.consoleNotConnected')}
          disabled={connState !== 'open'}
          className="mono"
          autoFocus
          list="mc-players"
        />
        <datalist id="mc-players">
          {players.map((p) => <option key={p} value={p} />)}
        </datalist>
        <Button variant="ghost" className="btn-sm" onClick={() => setPaletteOpen(true)} title={t('detail.commandPalette')}><IconBolt width={13} height={13} /></Button>
        <Button variant="primary" onClick={send} disabled={connState !== 'open'}>{t('common.send')}</Button>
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
                  else if (e.key === 'Enter' && paletteItems[paletteIdx]) { e.preventDefault(); pickPalette(paletteItems[paletteIdx]); }
                  else if (e.key === 'Escape') setPaletteOpen(false);
                }}
                placeholder={t('detail.palettePlaceholder')}
                className="mono w-full bg-transparent text-[13px] text-[var(--color-text)] outline-none placeholder:text-[var(--color-faint)]"
              />
              <kbd className="rounded border border-[var(--color-border)] px-1.5 py-0.5 text-[10px] text-[var(--color-faint)]">esc</kbd>
            </div>
            <div className="max-h-[300px] overflow-y-auto py-1">
              {paletteItems.length === 0 && (
                <div className="px-4 py-6 text-center text-[12px] text-[var(--color-faint)]">{t('detail.noMatchingCommands')}</div>
              )}
              {paletteItems.map((c, i) => (
                <button
                  key={c}
                  onMouseEnter={() => setPaletteIdx(i)}
                  onClick={() => pickPalette(c)}
                  className={`flex w-full items-center gap-3 px-3.5 py-2 text-left ${i === paletteIdx ? 'bg-[var(--color-accent)]/10' : ''}`}
                >
                  <span className="mono w-[110px] shrink-0 text-[12px] font-medium text-[var(--color-text)]">{c.trim()}</span>
                  <span className="truncate text-[11.5px] text-[var(--color-muted)]">{t(`detail.palette.${c.trim().replace(/ /g, '_')}`)}</span>
                </button>
              ))}
              {players.length > 0 && (
                <div className="border-t border-[var(--color-border-soft)] px-3.5 py-2">
                  <div className="pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">{t('detail.onlinePlayers')}</div>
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
const PROP_GROUPS: { titleKey: string; keys: { key: string; labelKey: string; hintKey?: string; type?: 'bool' | 'number' | 'select' | 'textarea'; options?: string[] }[] }[] = [
  {
    titleKey: 'props.groupServer',
    keys: [
      { key: 'motd', labelKey: 'props.motd', hintKey: 'props.motdHint', type: 'textarea' },
      { key: 'max-players', labelKey: 'props.maxPlayers', type: 'number' },
      { key: 'online-mode', labelKey: 'props.onlineMode', hintKey: 'props.onlineModeHint', type: 'bool' },
      { key: 'server-port', labelKey: 'props.serverPort', type: 'number' },
      { key: 'server-ip', labelKey: 'props.serverIp', hintKey: 'props.serverIpHint' },
      { key: 'hide-online-players', labelKey: 'props.hideOnlinePlayers', hintKey: 'props.hideOnlinePlayersHint', type: 'bool' },
    ],
  },
  {
    titleKey: 'props.groupGameplay',
    keys: [
      { key: 'gamemode', labelKey: 'props.gamemode', type: 'select', options: ['survival', 'creative', 'adventure', 'spectator'] },
      { key: 'difficulty', labelKey: 'props.difficulty', type: 'select', options: ['peaceful', 'easy', 'normal', 'hard'] },
      { key: 'hardcore', labelKey: 'props.hardcore', type: 'bool' },
      { key: 'force-gamemode', labelKey: 'props.forceGamemode', hintKey: 'props.forceGamemodeHint', type: 'bool' },
      { key: 'pvp', labelKey: 'props.pvp', type: 'bool' },
      { key: 'allow-flight', labelKey: 'props.allowFlight', type: 'bool' },
      { key: 'spawn-monsters', labelKey: 'props.spawnMonsters', type: 'bool' },
      { key: 'spawn-animals', labelKey: 'props.spawnAnimals', type: 'bool' },
      { key: 'spawn-npcs', labelKey: 'props.spawnNpcs', type: 'bool' },
      { key: 'spawn-protection', labelKey: 'props.spawnProtection', hintKey: 'props.spawnProtectionHint', type: 'number' },
    ],
  },
  {
    titleKey: 'props.groupWorld',
    keys: [
      { key: 'level-name', labelKey: 'props.levelName' },
      { key: 'level-seed', labelKey: 'props.levelSeed' },
      { key: 'level-type', labelKey: 'props.levelType', type: 'select', options: ['minecraft:normal', 'minecraft:flat', 'minecraft:large_biomes', 'minecraft:amplified', 'minecraft:single_biome_surface'] },
      { key: 'generate-structures', labelKey: 'props.generateStructures', type: 'bool' },
      { key: 'view-distance', labelKey: 'props.viewDistance', hintKey: 'props.chunksHint', type: 'number' },
      { key: 'simulation-distance', labelKey: 'props.simulationDistance', hintKey: 'props.chunksHint', type: 'number' },
      { key: 'max-world-size', labelKey: 'props.maxWorldSize', type: 'number' },
    ],
  },
  {
    titleKey: 'props.groupNetwork',
    keys: [
      { key: 'enable-query', labelKey: 'props.enableQuery', hintKey: 'props.enableQueryHint', type: 'bool' },
      { key: 'query.port', labelKey: 'props.queryPort', type: 'number' },
      { key: 'enable-rcon', labelKey: 'props.enableRcon', type: 'bool' },
      { key: 'rcon.port', labelKey: 'props.rconPort', type: 'number' },
      { key: 'broadcast-rcon-to-ops', labelKey: 'props.broadcastRcon', type: 'bool' },
      { key: 'network-compression-threshold', labelKey: 'props.compressionThreshold', hintKey: 'props.compressionHint', type: 'number' },
    ],
  },
];

const KNOWN_KEYS = new Set(PROP_GROUPS.flatMap((g) => g.keys.map((k) => k.key)));
const PROP_FILE = 'server.properties';

function PropertiesTab({ server }: { server: Server }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [values, setValues] = useState<Record<string, string>>({});
  const [order, setOrder] = useState<string[]>([]); // keys in file order
  const [rawLines, setRawLines] = useState<string[]>([]); // original file lines (comments etc.)
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const [query, setQuery] = useState('');
  const tick = useRefreshTick();
  const b64encode = (s: string) => btoa(unescape(encodeURIComponent(s)));
  const b64decode = (s: string) => decodeURIComponent(escape(atob(s)));

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await api.get<{ data: { content: string } }>(
        `/api/v1/servers/${server.id}/files?path=${encodeURIComponent(PROP_FILE)}&read=1`);
      const text = b64decode(r.data.content);
      const lines = text.split(/\r?\n/);
      setRawLines(lines);
      const v: Record<string, string> = {};
      const ord: string[] = [];
      for (const line of lines) {
        const m = line.match(/^\s*([A-Za-z0-9_.\-]+)\s*=\s*(.*)$/);
        if (m) { v[m[1]] = m[2].trim(); if (!ord.includes(m[1])) ord.push(m[1]); }
      }
      setValues(v); setOrder(ord); setDirty(false);
    } catch {
      // File missing (fresh server): start empty, user can still create it.
      setValues({}); setOrder([]); setRawLines([]); setDirty(false);
    } finally { setLoading(false); }
  }, [server.id]);

  useEffect(() => { if (!dirty) load(); }, [load, tick, dirty]);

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
      // Rebuild from the original lines so comments/blank lines survive;
      // key=value lines get the edited value, deleted keys are dropped,
      // brand-new keys are appended at the end.
      const keyRe = /^\s*([A-Za-z0-9_.\-]+)\s*=/;
      const emitted = new Set<string>();
      const out: string[] = [];
      for (const line of rawLines) {
        const m = line.match(keyRe);
        if (m) {
          if (m[1] in values) { out.push(`${m[1]}=${values[m[1]]}`); emitted.add(m[1]); }
          // else: key was deleted in the UI -> drop the line
        } else {
          out.push(line);
        }
      }
      for (const [k, v] of Object.entries(values)) {
        if (!emitted.has(k)) out.push(`${k}=${v}`);
      }
      await api.put(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(PROP_FILE)}`,
        { content: b64encode(out.join('\n') + '\n') });
      setDirty(false);
      toast.success(t('props.saved'));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.saveFailed'));
    } finally { setSaving(false); }
  };

  if (loading) return <Card><Loading label={t('props.loading')} /></Card>;

  const motd = values['motd'] ?? '';
  const q = query.trim().toLowerCase();
  const match = (key: string, labelKey?: string) =>
    !q || key.toLowerCase().includes(q) || (labelKey ? t(labelKey).toLowerCase().includes(q) : false);
  const otherKeys = order.filter((k) => !KNOWN_KEYS.has(k) && match(k));
  const groups = PROP_GROUPS
    .map((g) => ({ ...g, keys: g.keys.filter((f) => match(f.key, f.labelKey)) }))
    .filter((g) => g.keys.length > 0 || !q);

  const GROUP_ICONS = [<IconServer key="s" width={15} height={15} />, <IconGamepad key="g" width={15} height={15} />,
    <IconDisk key="w" width={15} height={15} />, <IconNetwork key="n" width={15} height={15} />];

  const renderField = (f: { key: string; labelKey: string; hintKey?: string; type?: string; options?: string[] }) => {
    const val = values[f.key] ?? '';
    const isMotd = f.key === 'motd';
    return (
      <div key={f.key} className={isMotd ? 'md:col-span-2' : ''}>
        <div className="h-full rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-panel2)]/50 p-3.5 transition-colors hover:border-[var(--color-border)] focus-within:border-[var(--color-accent)]/40">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <label className="text-[12.5px] font-medium text-[var(--color-text)]">{t(f.labelKey)}</label>
            <code className="rounded-md bg-[var(--color-panel3)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--color-faint)]">{f.key}</code>
          </div>
          {f.type === 'bool' ? (
            <div className="flex items-center justify-between gap-3">
              <span className={`text-[12px] ${val === 'true' ? 'text-[var(--color-ok)]' : 'text-[var(--color-faint)]'}`}>
                {val === 'true' ? t('props.enabled') : t('props.disabled')}
              </span>
              <label className="relative inline-flex shrink-0 cursor-pointer">
                <input type="checkbox" className="peer sr-only" checked={val === 'true'}
                  onChange={(e) => set(f.key, e.target.checked ? 'true' : 'false')} />
                <span className="h-6 w-11 rounded-full border border-[var(--color-border)] bg-[var(--color-panel3)] transition-colors peer-checked:border-transparent peer-checked:bg-[var(--color-ok)]
                  after:absolute after:left-0.5 after:top-0.5 after:h-[18px] after:w-[18px] after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
              </label>
            </div>
          ) : f.type === 'select' ? (
            <Select value={val} onChange={(e) => set(f.key, e.target.value)} className="w-full">
              <option value="">{t('props.unset')}</option>
              {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
            </Select>
          ) : f.type === 'textarea' ? (
            <Textarea value={val} onChange={(e) => set(f.key, e.target.value)} rows={2} className="w-full resize-y font-mono text-[12px]" />
          ) : (
            <Input type={f.type === 'number' ? 'number' : 'text'} value={val}
              onChange={(e) => set(f.key, e.target.value)} className="w-full" />
          )}
          {f.hintKey && !isMotd && <div className="mt-2 text-[10.5px] leading-relaxed text-[var(--color-faint)]">{t(f.hintKey)}</div>}
          {isMotd && (
            <div className="mt-3 overflow-hidden rounded-lg border border-[var(--color-border-soft)] bg-[#0a0e14]">
              <div className="border-b border-[var(--color-border-soft)] px-3 py-1.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[var(--color-faint)]">
                {t('props.preview')}
              </div>
              <div className="flex items-center gap-3 px-3 py-2.5">
                <GameIcon game={server.game} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-white">{server.name}</div>
                  <div className="truncate text-[12px] leading-snug text-[var(--color-muted)]">
                    {renderConsoleLine(motd || t('props.motdDefault')).map((s, i) =>
                      s.cls ? <span key={i} className={s.cls}>{s.text}</span> : <span key={i}>{s.text}</span>)}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--color-faint)]">
                    {server.version} · port {values['server-port'] || '25565'}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[13px] font-bold text-[var(--color-ok)]">●</div>
                  <div className="font-mono text-[9.5px] text-[var(--color-faint)]">{values['max-players'] || '20'} slots</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <Card className="!p-0 overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--color-border-soft)] px-5 py-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent)]/10 text-[var(--color-accent)]">
            <IconSliders width={18} height={18} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="mono text-[13px] font-semibold text-[var(--color-text)]">server.properties</span>
              {dirty && <span className="rounded-full border border-[var(--color-warn)]/30 bg-[var(--color-warn)]/10 px-2 py-0.5 text-[10px] font-medium text-[var(--color-warn)]">{t('props.modified')}</span>}
            </div>
            <div className="truncate text-[11.5px] text-[var(--color-muted)]">{t('props.subtitle')}</div>
          </div>
          <div className="input-wrap w-full sm:w-56">
            <IconSearch width={13} height={13} />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('props.searchPlaceholder')} />
          </div>
          <Button variant="ghost" className="btn-sm" onClick={load} title={t('common.reload')}><IconRefresh width={13} height={13} /></Button>
          <Button variant="primary" className="btn-sm" onClick={save} disabled={saving || !dirty}>
            {saving ? t('common.saving') : t('common.saveChanges')}
          </Button>
        </div>
        {error && <div className="px-5 pt-4"><ErrorBox message={error} /></div>}
        {dirty && <div className="mx-5 mt-4 rounded-lg border border-[var(--color-warn)]/30 bg-[var(--color-warn)]/10 px-3 py-2 text-[11.5px] text-[var(--color-warn)]">{t('props.unsavedWarn')}</div>}
      </Card>

      {groups.length === 0 && (
        <Card><Empty title={t('props.noMatch')} /></Card>
      )}

      {groups.map((g, gi) => (
        <Card key={g.titleKey} className="!p-0 overflow-hidden">
          <div className="flex items-center gap-3 border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/60 px-5 py-3.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-accent)]/10 text-[var(--color-accent)]">
              {GROUP_ICONS[gi % GROUP_ICONS.length]}
            </div>
            <div className="text-[13px] font-semibold text-[var(--color-text)]">{t(g.titleKey)}</div>
            <span className="ml-auto"><Badge tone="muted">{g.keys.length}</Badge></span>
          </div>
          <div className="grid gap-3 p-4 md:grid-cols-2">
            {g.keys.map(renderField)}
          </div>
        </Card>
      ))}

      <Card className="!p-0 overflow-hidden">
        <div className="flex items-center gap-3 border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/60 px-5 py-3.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-accent)]/10 text-[var(--color-accent)]">
            <IconEdit width={15} height={15} />
          </div>
          <div className="text-[13px] font-semibold text-[var(--color-text)]">{t('props.other')}</div>
          <span className="ml-auto"><Badge tone="muted">{otherKeys.length}</Badge></span>
        </div>
        <div className="p-4">
          {otherKeys.length === 0 && <div className="mb-3 text-[11.5px] text-[var(--color-faint)]">{t('props.noCustom')}</div>}
          <div className="space-y-2">
            {otherKeys.map((k) => (
              <div key={k} className="flex items-center gap-2 rounded-lg border border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 px-3 py-2">
                <code className="w-44 shrink-0 truncate rounded-md bg-[var(--color-panel3)] px-1.5 py-1 font-mono text-[11px] text-[var(--color-text)]">{k}</code>
                <Input value={values[k] ?? ''} onChange={(e) => set(k, e.target.value)} className="mono min-w-0 flex-1" />
                <button onClick={() => {
                  setValues((v) => { const n = { ...v }; delete n[k]; return n; });
                  setOrder((o) => o.filter((x) => x !== k)); setDirty(true);
                }} className="shrink-0 rounded-md p-1.5 text-[var(--color-faint)] transition-colors hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)]" title={t('props.removeProperty')}><IconTrash width={13} height={13} /></button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder={t('props.newKeyPlaceholder')} className="mono w-48" />
            <Input value={newVal} onChange={(e) => setNewVal(e.target.value)} placeholder={t('props.valuePlaceholder')} className="mono min-w-40 flex-1"
              onKeyDown={(e) => { if (e.key === 'Enter') addCustom(); }} />
            <Button variant="default" className="btn-sm" onClick={addCustom} disabled={!newKey.trim()}><IconPlus width={13} height={13} />{t('common.add')}</Button>
          </div>
        </div>
      </Card>

      {dirty && (
        <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-panel)]/95 px-4 py-3 shadow-2xl shadow-black/40 backdrop-blur">
          <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--color-warn)]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--color-warn)]" />
            {t('props.unsavedWarn')}
          </div>
          <Button variant="primary" className="btn-sm" onClick={save} disabled={saving || !dirty}>
            {saving ? t('common.saving') : t('common.saveChanges')}
          </Button>
        </div>
      )}
    </div>
  );
}

// ---- Files -----------------------------------------------------------------

function FilesTab({ server, initialPath = '.', onNavigate }: {
  server: Server;
  initialPath?: string;
  onNavigate?: (path: string) => void;
}) {
  const { t } = useTranslation();
  const [path, setPath] = useState(initialPath);
  const [entries, setEntries] = useState<FSEntry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [delFile, setDelFile] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [newItemOpen, setNewItemOpen] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [newItemType, setNewItemType] = useState<'file' | 'folder'>('file');
  const [creating, setCreating] = useState(false);
  const [multiDeleting, setMultiDeleting] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const tick = useRefreshTick();
  const [searchResults, setSearchResults] = useState<FSEntry[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  // Folder picker needs the non-standard webkitdirectory attribute.
  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '');
  }, []);

  // Recursive filename search (debounced); results are server-root-relative.
  useEffect(() => {
    const q = searchQ.trim();
    if (q.length < 2) { setSearchResults(null); setSearching(false); return; }
    setSearching(true);
    const t = setTimeout(() => {
      api.get<{ data: { entries: FSEntry[] } }>(
        `/api/v1/servers/${server.id}/files/search?q=${encodeURIComponent(q)}&path=${encodeURIComponent(path === '.' ? '.' : path)}`)
        .then((r) => setSearchResults(r.data.entries ?? []))
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [searchQ, path, server.id]);

  const loadDir = useCallback((p: string) => {
    setLoading(true);
    setError('');
    api.get<{ data: { entries: FSEntry[] } }>(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(p)}`)
      .then((r) => { setEntries(r.data.entries ?? []); setPath(p); setSelected(new Set()); setSearchQ(''); setSearchResults(null); onNavigate?.(p); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [server.id]);

  useEffect(() => { loadDir(initialPath); }, [loadDir, initialPath, tick]);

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

  const openFilePath = async (rel: string) => {
    try {
      const r = await api.get<{ data: { content: string } }>(
        `/api/v1/servers/${server.id}/files?path=${encodeURIComponent(rel)}&read=1`);
      setEditing(rel);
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
      setError(e instanceof Error ? e.message : t('common.deleteFailed'));
    }
  };

  const toggleSelect = (name: string) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(name)) n.delete(name); else n.add(name);
      return n;
    });
  };

  const doMultiDelete = async () => {
    const targets = [...selected];
    if (!targets.length) return;
    setMultiDeleting(true);
    setError('');
    let failed = 0;
    for (const rel of targets) {
      try {
        await api.del(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(joinPath(path, rel))}`);
      } catch { failed++; }
    }
    setMultiDeleting(false);
    loadDir(path);
    if (failed > 0) setError(t('detail.multiDeleteFailed', { count: failed }));
  };

  const createItem = async () => {
    const name = newItemName.trim();
    if (!name) return;
    setCreating(true);
    setError('');
    try {
      const target = joinPath(path, name);
      if (newItemType === 'folder') {
        await api.post(`/api/v1/servers/${server.id}/files/mkdir?path=${encodeURIComponent(target)}`);
      } else {
        // Empty base64 payload creates an empty file.
        await api.put(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(target)}`, { content: '' });
      }
      setNewItemOpen(false);
      setNewItemName('');
      loadDir(path);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create item');
    } finally {
      setCreating(false);
    }
  };

  const uploadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    setError('');
    try {
      const b64 = await fileToB64(f);
      await api.put(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(joinPath(path, f.name))}`, { content: b64 });
      loadDir(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('detail.uploadFailed'));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const fileToB64 = async (f: File): Promise<string> => {
    const buf = await f.arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  };

  // Shared parallel uploader; rel is the target path relative to `path`.
  const runUploads = async (jobs: { f: File; rel: string }[]) => {
    setUploading(true);
    setError('');
    setUploadProgress({ done: 0, total: jobs.length });
    const queue = [...jobs];
    let failed = 0;
    const worker = async () => {
      while (queue.length) {
        const { f, rel } = queue.shift()!;
        try {
          const b64 = await fileToB64(f);
          await api.put(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(joinPath(path, rel))}`, { content: b64 });
        } catch {
          failed++;
        }
        setUploadProgress((p) => p && { ...p, done: p.done + 1 });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    setUploadProgress(null);
    setUploading(false);
    loadDir(path);
    if (failed > 0) setError(t('detail.uploadFolderFailed', { count: failed }));
  };

  // Folder upload (e.g. a whole world/): preserves the relative paths.
  const uploadFolder = async (e: ChangeEvent<HTMLInputElement>) => {
    const all = Array.from(e.target.files ?? []);
    if (folderInput.current) folderInput.current.value = '';
    if (!all.length) return;
    // webkitRelativePath already includes the picked folder as its first
    // segment — keep it whole so "world/" itself is recreated.
    await runUploads(all.map((f) => ({
      f,
      rel: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
    })));
  };

  // Drag & drop upload (files only; folders come through the folder picker).
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) void runUploads(files.map((f) => ({ f, rel: f.name })));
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
            <Button onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={saveFile}>{t('common.save')}</Button>
          </div>
        </div>
        <Textarea value={editContent} onChange={(e) => setEditContent(e.target.value)}
          className="h-[540px] resize-none rounded-none border-0 text-[13px]" spellCheck={false} />
      </Card>
    );
  }

  return (
    <div
      className="relative"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
    {dragOver && (
      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-sm font-semibold text-[var(--color-accent-bright)]">
        {t('detail.dropFilesHere')}
      </div>
    )}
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
          <div className="input-wrap w-60">
            <IconSearch width={14} height={14} />
            <Input value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder={t('detail.searchFiles')} />
          </div>
          <Button
            variant={selectMode ? 'primary' : 'ghost'}
            className="btn-sm"
            onClick={() => { setSelectMode((m) => !m); if (selectMode) setSelected(new Set()); }}
          >
            {t('detail.select')}
          </Button>
          {selectMode && entries.length > 0 && (
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--color-muted)]" title={t('detail.selectAll')}>
              <CheckBox
                checked={selected.size === entries.length && entries.length > 0}
                indeterminate={selected.size > 0 && selected.size < entries.length}
                onChange={(v) => setSelected(v ? new Set(entries.map((x) => x.name)) : new Set())}
                small
              />
              {t('detail.selectAll')}
            </label>
          )}
          {selectMode && selected.size > 0 && (
            <>
              <span className="text-xs text-[var(--color-muted)]">{t('detail.selectedCount', { count: selected.size })}</span>
              <Button variant="danger" className="btn-sm" onClick={doMultiDelete} disabled={multiDeleting}>
                <IconTrash width={13} height={13} /> {multiDeleting ? t('common.deleting') : t('common.delete')}
              </Button>
            </>
          )}
          <Button className="btn-sm" onClick={() => { setNewItemType('file'); setNewItemName(''); setNewItemOpen(true); }}>
            <IconPlus width={13} height={13} /> {t('detail.new')}
          </Button>
          <Button className="btn-sm" onClick={() => fileInput.current?.click()} disabled={uploading}>
            <IconUpload width={13} height={13} /> {uploadProgress ? `${uploadProgress.done}/${uploadProgress.total}` : uploading ? t('common.working') : t('detail.upload')}
          </Button>
          <Button className="btn-sm" onClick={() => folderInput.current?.click()} disabled={uploading} title={t('detail.uploadFolderHint')}>
            <IconFolder width={13} height={13} /> {t('detail.uploadFolder')}
          </Button>
          <input ref={fileInput} type="file" className="hidden" onChange={uploadFile} />
          <input ref={folderInput} type="file" className="hidden" onChange={uploadFolder} />
        </div>
      </div>

      {error && <div className="px-4 pt-3"><ErrorBox message={error} /></div>}
      {searchResults !== null ? (
        <table className="w-full text-sm">
          <tbody>
            {searchResults.map((e) => (
              <tr key={e.name} className="border-b border-[var(--color-border-soft)]/60 transition-colors hover:bg-[var(--color-panel2)]/50">
                <td className="td w-full">
                  {e.is_dir ? (
                    <button className="flex items-center gap-2.5 text-[var(--color-accent-bright)] hover:underline"
                      onClick={() => loadDir(e.name)}>
                      <IconFolder width={16} height={16} className="text-[var(--color-warn)]" />
                      <span className="mono text-[13px]">{e.name}/</span>
                    </button>
                  ) : (
                    <button className="flex items-center gap-2.5 hover:text-[var(--color-accent-bright)]"
                      onClick={() => openFilePath(e.name)}>
                      <IconFile width={16} height={16} className="text-[var(--color-faint)]" />
                      <span className="mono text-[13px]">{e.name}</span>
                    </button>
                  )}
                </td>
                <td className="td w-28 text-right text-xs text-[var(--color-muted)]">
                  {e.is_dir ? '·' : formatSize(e.size)}
                </td>
                <td className="td w-24 text-right text-xs text-[var(--color-faint)]">
                  {e.is_dir ? '' : fmtDate(e.modified * 1000)}
                </td>
              </tr>
            ))}
            {searchResults.length === 0 && !searching && (
              <tr><td className="px-4 py-10 text-center text-[var(--color-faint)]">{t('detail.noSearchResults')}</td></tr>
            )}
            {searching && (
              <tr><td className="px-4 py-6 text-center text-[var(--color-faint)]">{t('detail.searching')}</td></tr>
            )}
          </tbody>
        </table>
      ) : loading ? <div className="p-6"><Loading /></div> : entries.length === 0 ? (
        <div className="flex flex-col items-center gap-2.5 py-16 text-[var(--color-faint)]">
          <IconFolder width={30} height={30} />
          <div className="text-sm font-medium">{t('detail.dirEmpty')}</div>
          <div className="text-xs">{t('detail.dirEmptyHint')}</div>
        </div>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {[...entries].sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name)).map((e) => (
              <tr key={e.name} className={`border-b border-[var(--color-border-soft)]/60 transition-colors hover:bg-[var(--color-panel2)]/50 ${selected.has(e.name) ? 'bg-[var(--color-accent)]/5' : ''}`}>
                {selectMode && (
                  <td className="td w-8">
                    <CheckBox checked={selected.has(e.name)} onChange={() => toggleSelect(e.name)} small />
                  </td>
                )}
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
                  {e.is_dir ? '' : fmtDate(e.modified * 1000)}
                </td>
                <td className="td w-44">
                  <div className="flex justify-end gap-1">
                    {!e.is_dir && <Button variant="ghost" className="btn-sm" onClick={() => download(e.name)} title={t('common.download')}><IconDownload width={13} height={13} /></Button>}
                    {!e.is_dir && <Button variant="ghost" className="btn-sm" onClick={() => openFile(e.name)} title={t('common.edit')}><IconEdit width={13} height={13} /></Button>}
                    <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" onClick={() => deleteEntry(e.name)} title={t('common.delete')}><IconTrash width={13} height={13} /></Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ConfirmDialog
        open={!!delFile}
        onClose={() => setDelFile(null)}
        onConfirm={doDeleteFile}
        title={t('detail.deleteFileTitle', { name: delFile ?? '' })}
        confirmText={t('common.delete')}
      >
        {t('detail.deleteFileBody')}
      </ConfirmDialog>
      <Modal
        open={newItemOpen}
        onClose={() => setNewItemOpen(false)}
        title={t('detail.newItemTitle')}
        subtitle={path === '.' ? t('detail.newItemRoot') : path}
        icon={<IconPlus width={17} height={17} />}
        footer={
          <>
            <Button onClick={() => setNewItemOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={createItem} disabled={creating || !newItemName.trim()}>
              {creating ? t('common.working') : t('common.create')}
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <Field label={t('detail.itemType')}>
            <Select value={newItemType} onChange={(e) => setNewItemType(e.target.value as 'file' | 'folder')} className="w-full">
              <option value="file">{t('detail.typeFile')}</option>
              <option value="folder">{t('detail.typeFolder')}</option>
            </Select>
          </Field>
          <Field label={t('common.name')}>
            <Input
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
              placeholder={newItemType === 'folder' ? t('detail.newFolderPlaceholder') : 'e.g. server.properties'}
              autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') createItem(); }}
            />
          </Field>
        </div>
      </Modal>
    </Card>
    </div>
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
  const { t } = useTranslation();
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
      toast.success(t('detail.backupStarted'));
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('detail.backupFailed'));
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
      toast.success(t('detail.restoring', { name: b.name }));
      setConfirmBk(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('detail.restoreFailed'));
    } finally {
      setBusy('');
    }
  };

  const remove = async () => {
    const b = confirmBk?.b;
    if (!b) return;
    try {
      await api.del(`/api/v1/backups/${b.id}`);
      toast.success(t('detail.backupDeleted', { name: b.name }));
      setConfirmBk(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.deleteFailed'));
    }
  };

  if (!backups) return <Loading />;

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 px-4 py-3">
        <span className="text-sm font-medium">{t('detail.backupsTitle')}</span>
        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--color-muted)]" title={t('detail.worldOnlyTitle')}>
            <CheckBox checked={worldOnly} onChange={setWorldOnly} small />
            {t('detail.worldOnlyLabel')}
          </label>
          <Button variant="primary" className="btn-sm" onClick={create} disabled={!!busy}>
            {busy === 'create' ? t('common.creating') : t('detail.createBackup')}
          </Button>
        </div>
      </div>
      {error && <div className="px-4 pt-3"><ErrorBox message={error} /></div>}
      {backups.length === 0 ? (
        <Empty title={t('detail.noBackups')} hint={t('detail.noBackupsHint')} />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="th">{t('common.name')}</th><th className="th">{t('common.status')}</th><th className="th">{t('common.size')}</th>
              <th className="th">{t('common.created')}</th><th className="th"></th>
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.id} className="hover:bg-[var(--color-panel2)]/50">
                <td className="td font-medium">{b.name}</td>
                <td className="td"><Badge tone={statusTone(b.status)}>{b.status}</Badge></td>
                <td className="td text-[var(--color-muted)]">{b.size_bytes ? formatSize(b.size_bytes) : '·'}</td>
                <td className="td text-[var(--color-muted)]">{fmtDateTime(b.created_at)}</td>
                <td className="td">
                  <div className="flex justify-end gap-1">
                    {b.status === 'ready' && (
                      <>
                        <Button variant="ghost" className="btn-sm" title={t('common.download')}
                          onClick={() => window.open(`/api/v1/backups/${b.id}/download`, '_blank')}>
                          <IconDownload width={13} height={13} />
                        </Button>
                        <Button variant="ghost" className="btn-sm" disabled={!!busy} onClick={() => setConfirmBk({ action: 'restore', b })}>{t('detail.restore')}</Button>
                      </>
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
        title={confirmBk?.action === 'restore' ? t('detail.restoreTitle', { name: confirmBk.b.name }) : t('detail.deleteBkTitle', { name: confirmBk?.b.name ?? '' })}
        confirmText={confirmBk?.action === 'restore' ? t('detail.restoreBackup') : t('detail.deleteBackup')}
        busy={!!busy}
        danger={confirmBk?.action !== 'restore'}
      >
        {confirmBk?.action === 'restore'
          ? t('detail.restoreWarn')
          : t('detail.deleteBkWarn')}
      </ConfirmDialog>
    </Card>
  );
}

// ---- Settings --------------------------------------------------------------

function SettingsTab({ server, onSaved }: { server: Server; onSaved: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(server.name);
  const toast = useToast();
  const [description, setDescription] = useState(server.description);
  const [memory, setMemory] = useState(String(server.memory_mb));
  const [memoryMin, setMemoryMin] = useState(server.memory_min_mb ? String(server.memory_min_mb) : '');
  const [ports, setPorts] = useState((server.ports ?? []).join(', '));
  const [envText, setEnvText] = useState(JSON.stringify(server.env ?? {}, null, 2));
  const [network, setNetwork] = useState(server.network ?? '');
  const [backupInterval, setBackupInterval] = useState(String(server.backup_interval_min ?? 0));
  const [backupKeep, setBackupKeep] = useState(String(server.backup_keep ?? 0));
  const [backupWorldOnly, setBackupWorldOnly] = useState(server.backup_world_only ?? false);
  const [autoRestart, setAutoRestart] = useState(server.auto_restart ?? false);
  const [restartInterval, setRestartInterval] = useState(String(server.auto_restart_interval_min ?? 1440));
  const [restartWarn, setRestartWarn] = useState(String(server.auto_restart_warn_min ?? 5));
  const [webhookUrl, setWebhookUrl] = useState(server.webhook_url ?? '');
  const [pluginsAutoUpdate, setPluginsAutoUpdate] = useState(server.plugins_auto_update ?? false);
  const [iconPreview, setIconPreview] = useState<string | null>(null);
  const [iconBusy, setIconBusy] = useState(false);
  const iconInputRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Load current server-icon.png preview (64x64, shown in the server list).
  useEffect(() => {
    api.get<{ data: { content: string } }>(
      `/api/v1/servers/${server.id}/files?path=${encodeURIComponent('server-icon.png')}&read=1`)
      .then((r) => setIconPreview(`data:image/png;base64,${r.data.content}`))
      .catch(() => setIconPreview(null));
  }, [server.id]);

  const uploadIcon = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIconBusy(true);
    try {
      const buf = await file.arrayBuffer();
      let bin = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const b64 = btoa(bin);
      await api.post(`/api/v1/servers/${server.id}/icon`, { content: b64 });
      setIconPreview(`data:image/png;base64,${b64}`);
      toast.success(t('settingsTab.iconUploaded'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('common.uploadFailed'));
    } finally {
      setIconBusy(false);
    }
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      let env: Record<string, string> | undefined;
      try { env = JSON.parse(envText); } catch { throw new Error('Environment must be valid JSON'); }
      const memMB = parseInt(memory, 10);
      const memMinMB = memoryMin.trim() ? parseInt(memoryMin, 10) : 0;
      const parsedPorts = ports
        .split(/[,\s]+/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => parseInt(p, 10));
      if (parsedPorts.length === 0 || parsedPorts.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) {
        throw new Error(t('settingsTab.portsInvalid', { defaultValue: 'Ports must be valid numbers (1-65535), comma separated.' }));
      }
      await api.patch(`/api/v1/servers/${server.id}`, {
        name, description, memory_mb: memMB, memory_min_mb: memMinMB, env,
        ports: parsedPorts,
        network: network.trim(), backup_interval_min: parseInt(backupInterval, 10) || 0,
        backup_keep: parseInt(backupKeep, 10) || 0, backup_world_only: backupWorldOnly,
        auto_restart: autoRestart, auto_restart_interval_min: parseInt(restartInterval, 10) || 1440,
        auto_restart_warn_min: parseInt(restartWarn, 10) || 0,
        webhook_url: webhookUrl.trim(), plugins_auto_update: pluginsAutoUpdate,
      });
      setMsg({ ok: true, text: t('common.saved') });
      toast.success(t('settingsTab.savedToast'));
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : t('common.saveFailed') });
      toast.error(err instanceof Error ? err.message : t('common.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <h3 className="mb-4 text-sm font-semibold">{t('settingsTab.general')}</h3>
        <div className="space-y-3.5">
          <Field label={t('common.name')}><Input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
          <Field label={t('common.description')}><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('settingsTab.memMax')} hint={t('settingsTab.memMaxHint')}>
              <Input type="number" value={memory} onChange={(e) => setMemory(e.target.value)} min={128} max={65536} />
            </Field>
            <Field label={t('settingsTab.memMin')} hint={t('settingsTab.memMinHint')}>
              <Input type="number" value={memoryMin} onChange={(e) => setMemoryMin(e.target.value)} min={0} max={65536} placeholder="0" />
            </Field>
          </div>
          <Field label={t('settingsTab.ports', { defaultValue: 'Ports' })} hint={t('settingsTab.portsHint', { defaultValue: 'Comma separated (e.g. 25565). Takes effect after restart.' })}>
            <Input value={ports} onChange={(e) => setPorts(e.target.value)} placeholder="25565" />
          </Field>
          <Field label={t('settingsTab.serverIcon')} hint={t('settingsTab.serverIconHint')}>
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)]">
                {iconPreview
                  ? <img src={iconPreview} alt="" className="h-full w-full object-cover" />
                  : <GameIcon game={server.game} size={24} />}
              </div>
              <input ref={iconInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={uploadIcon} />
              <Button type="button" variant="ghost" disabled={iconBusy} onClick={() => iconInputRef.current?.click()}>
                {iconBusy ? t('common.uploading') : t('settingsTab.uploadIcon')}
              </Button>
            </div>
          </Field>
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">{t('settingsTab.envVars')}</h3>
        <p className="mb-3 text-xs text-[var(--color-faint)]">{t('settingsTab.envVarsHint')}</p>
        <Textarea value={envText} onChange={(e) => setEnvText(e.target.value)} className="h-56 text-[12.5px]" spellCheck={false} />
        <div className="mt-3 flex items-center gap-2 text-xs text-[var(--color-faint)]">
          <IconClock width={13} height={13} /> {t('settingsTab.envRestartNote')}
        </div>

      </Card>

      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">{t('settingsTab.network')}</h3>
        <p className="mb-3 text-xs text-[var(--color-faint)]">{t('settingsTab.networkHint')}</p>
        <Field label={t('settingsTab.networkName')}>
          <Input value={network} onChange={(e) => setNetwork(e.target.value)} placeholder={t('settingsTab.networkPlaceholder')} />
        </Field>
        <div className="mt-3 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3 text-xs text-[var(--color-muted)]">
          <p className="font-medium text-[var(--color-text)]">{t('settingsTab.dockerNetTitle')}</p>
          <p className="mt-1">{t('settingsTab.dockerNetBody')}</p>
          <p className="mt-2">{t('settingsTab.dockerNetCmdLabel')}</p>
          <pre className="mt-1 overflow-x-auto rounded bg-black/20 p-2 text-[11px] text-[var(--color-text)]"><code>docker inspect &lt;container-name&gt; --format '&#123;&#123;.NetworkSettings.Gateway&#125;&#125;'</code></pre>
        </div>

      </Card>

      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">{t('settingsTab.scheduledBackups')}</h3>
        <p className="mb-3 text-xs text-[var(--color-faint)]">{t('settingsTab.scheduledBackupsHint')}</p>
        <div className="space-y-3">
          <Field label={t('settingsTab.interval')} hint={t('settingsTab.intervalHint')}>
            <Select value={backupInterval} onChange={(e) => setBackupInterval(e.target.value)} className="w-full">
              <option value="0">{t('settingsTab.intervalOff')}</option>
              <option value="60">{t('settingsTab.intervalHour')}</option>
              <option value="360">{t('settingsTab.interval6h')}</option>
              <option value="720">{t('settingsTab.interval12h')}</option>
              <option value="1440">{t('settingsTab.intervalDaily')}</option>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('settingsTab.keepBackups')} hint={t('settingsTab.keepBackupsHint')}>
              <Input type="number" value={backupKeep} onChange={(e) => setBackupKeep(e.target.value)} min={0} max={365} placeholder="0" />
            </Field>
            <Field label={t('settingsTab.backupContents')}>
              <label className="flex cursor-pointer items-center gap-2 pt-1.5">
                <CheckBox checked={backupWorldOnly} onChange={setBackupWorldOnly} small />
                <span className="text-[12px] text-[var(--color-muted)]">{t('settingsTab.worldFoldersOnly')}</span>
              </label>
            </Field>
          </div>
        </div>

      </Card>

      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">{t('settingsTab.automation')}</h3>
        <p className="mb-3 text-xs text-[var(--color-faint)]">{t('settingsTab.automationHint')}</p>
        <div className="space-y-3">
          <label className="flex cursor-pointer items-center gap-2">
            <CheckBox checked={autoRestart} onChange={setAutoRestart} small />
            <span className="text-[12px] text-[var(--color-muted)]">{t('settingsTab.autoRestart')}</span>
          </label>
          {autoRestart && (
            <div className="grid grid-cols-2 gap-3 pl-6">
              <Field label={t('settingsTab.restartInterval')} hint={t('settingsTab.restartIntervalHint')}>
                <Select value={restartInterval} onChange={(e) => setRestartInterval(e.target.value)} className="w-full">
                  <option value="60">{t('settingsTab.intervalHour')}</option>
                  <option value="360">{t('settingsTab.interval6h')}</option>
                  <option value="720">{t('settingsTab.interval12h')}</option>
                  <option value="1440">{t('settingsTab.intervalDaily')}</option>
                  <option value="10080">{t('settingsTab.intervalWeekly', { defaultValue: 'Weekly' })}</option>
                </Select>
              </Field>
              <Field label={t('settingsTab.restartWarn')} hint={t('settingsTab.restartWarnHint')}>
                <Input type="number" value={restartWarn} onChange={(e) => setRestartWarn(e.target.value)} min={0} max={120} />
              </Field>
            </div>
          )}
          <Field label={t('settingsTab.webhookUrl')} hint={t('settingsTab.webhookUrlHint')}>
            <Input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="https://discord.com/api/webhooks/…" />
          </Field>
          <label className="flex cursor-pointer items-center gap-2">
            <CheckBox checked={pluginsAutoUpdate} onChange={setPluginsAutoUpdate} small />
            <span className="text-[12px] text-[var(--color-muted)]">{t('settingsTab.pluginsAutoUpdate')}</span>
          </label>
          <p className="text-[11px] text-[var(--color-faint)]">{t('settingsTab.pluginsAutoUpdateHint')}</p>
        </div>

      </Card>
      <div className="lg:col-span-2"><SaveRow busy={busy} msg={msg} /></div>
    </form>
  );
}

function SaveRow({ busy, msg }: { busy: boolean; msg: { ok: boolean; text: string } | null }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3 pt-3">
      <Button type="submit" variant="primary" disabled={busy}>{busy ? t('common.saving') : t('common.saveChanges')}</Button>
      {msg && (msg.ok ? <SuccessBox message={msg.text} /> : <ErrorBox message={msg.text} />)}
    </div>
  );
}

// ---- Players (ops / whitelist) ------------------------------------------------

interface PlayerEntry { uuid: string; name: string; level?: number }

function PlayersTab({ server }: { server: Server }) {
  const { t } = useTranslation();
  const toast = useToast();
  const tick = useRefreshTick();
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
      setError(e instanceof Error ? e.message : t('players.loadFailed'));
    }
  }, [server.id]);

  useEffect(() => { load(); }, [load, tick]);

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
      toast.success(t('players.addedToast', { name: lu.data.name, list: kind === 'ops' ? t('players.operators') : t('players.whitelist'), suffix: lu.data.online ? '' : t('players.offlineUuid') }));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('players.addFailed'));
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
      toast.success(t('players.removedToast', { name: p.name }));
      setDelPlayer(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.deleteFailed'));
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
          placeholder={t('players.usernamePlaceholder')}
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
          {busy === kind ? '…' : t('common.add')}
        </Button>
      </div>

      {list.length === 0 ? (
        <p className="rounded-lg bg-[var(--color-panel2)]/50 px-3 py-4 text-center text-xs text-[var(--color-faint)]">{t('common.none')}</p>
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
              <button onClick={() => setDelPlayer({ kind, p })} title={t('common.remove')}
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
        {t('players.infoText')}{' '}<span className="mono">ops.json</span>{' '}
        {t('players.infoText2')}{' '}<span className="mono">whitelist.json</span>{' '}
        {t('players.infoText3')}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {section('ops', t('players.operators'), t('players.operatorsHint'), ops)}
        {section('whitelist', t('players.whitelist'), t('players.whitelistHint'), wl)}
      </div>
      <ConfirmDialog
        open={!!delPlayer}
        onClose={() => setDelPlayer(null)}
        onConfirm={remove}
        title={t('players.removeTitle', { name: delPlayer?.p.name ?? '' })}
        confirmText={t('common.remove')}
        danger={false}
      >
        {delPlayer?.kind === 'ops' ? t('players.removeOpsBody') : t('players.removeWlBody')}
      </ConfirmDialog>
    </div>
  );
}
