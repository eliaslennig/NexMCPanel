import { FormEvent, useEffect, useState } from 'react';
import { useRefreshTick } from '../lib/refresh';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  Badge, Button, Card, ConfirmDialog, CopyButton, Empty, ErrorBox, Field, Input, Loading,
  Modal, PageHeader, Progress, Select, Sparkline, statusTone,
} from '../components/ui';
import { useToast } from '../components/Toast';
import {
  IconCheck, IconClock, IconCpu, IconDownload, IconHardDrive, IconKey, IconMemory,
  IconNode, IconPlus, IconRefresh, IconServer, IconTerminal, IconTrash,
} from '../components/icons';
import { fmtTime } from '../lib/dates';
import { compareVersions } from '../lib/version';

interface Node {
  id: string; name: string; fqdn: string; daemon_port: number; status: string;
  agent_version?: string; os?: string; arch?: string; cpu_cores?: number;
  memory_bytes?: number; disk_bytes?: number; disk_used_bytes?: number;
  server_count: number; last_seen_at?: string;
}
interface EnrollInfo {
  id: string; name: string; token: string; url: string; dataDir: string;
}

export default function Nodes() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const toast = useToast();
  const [nodes, setNodes] = useState<Node[] | null>(null);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [enroll, setEnroll] = useState<EnrollInfo | null>(null);
  const [rotateTarget, setRotateTarget] = useState<Node | null>(null);
  const [delNode, setDelNode] = useState<Node | null>(null);
  const [latestAgent, setLatestAgent] = useState('');
  const tick = useRefreshTick();
  const canManage = !!me;

  const load = () => {
    api.get<{ data: Node[] }>('/api/v1/nodes').then((r) => setNodes(r.data)).catch((e) => setError(e.message));
  };
  useEffect(load, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Latest published agent version, for the per-node update button.
    api.get<{ data: { latest_version?: string | null } }>('/api/v1/updates')
      .then((r) => setLatestAgent(r.data.latest_version ?? ''))
      .catch(() => {});
  }, []);

  const remove = async () => {
    if (!delNode) return;
    try {
      await api.del(`/api/v1/nodes/${delNode.id}`);
      toast.success(t('nodes.removedToast', { name: delNode.name }));
      setDelNode(null);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.deleteFailed'));
    }
  };

  const updateAgent = async (n: Node) => {
    try {
      await api.post(`/api/v1/nodes/${n.id}/agent-update`, {});
      toast.success(t('nodes.updateQueued', { name: n.name }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.actionFailed'));
    }
  };

  const rotate = async (n: Node) => {
    try {
      const r = await api.post<{ data: { agent_token: string } }>(`/api/v1/nodes/${n.id}/token`);
      setRotateTarget(null);
      toast.success(t('nodes.tokenRotatedToast'));
      setEnroll({ id: n.id, name: n.name, token: r.data.agent_token, url: '', dataDir: '' });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.actionFailed'));
    }
  };

  return (
    <div className="fade-in">
      <PageHeader
        title={t('nodes.title')}
        subtitle={t('nodes.subtitle')}
        actions={canManage ? <Button variant="primary" onClick={() => setShowCreate(true)}><IconPlus width={15} height={15} />{t('nodes.addNode')}</Button> : undefined}
      />
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      {!nodes ? <Loading /> : nodes.length === 0 ? (
        <Card><Empty
          title={t('nodes.empty')}
          hint={t('nodes.emptyHint')}
          action={canManage ? <Button variant="primary" onClick={() => setShowCreate(true)}><IconPlus width={15} height={15} />{t('nodes.addFirst')}</Button> : undefined}
        /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {nodes.map((n) => <NodeCard key={n.id} node={n} canManage={!!canManage} latestAgent={latestAgent} onUpdateAgent={() => updateAgent(n)} onRotate={() => setRotateTarget(n)} onRemove={() => setDelNode(n)} />)}
        </div>
      )}

      {showCreate && (
        <CreateNodeModal
          onClose={() => setShowCreate(false)}
          onCreated={(data) => { setShowCreate(false); setEnroll(data); load(); toast.success(t('nodes.createdToast', { name: data.name })); }}
        />
      )}
      {rotateTarget && (
        <Modal
          open onClose={() => setRotateTarget(null)}
          title={t('nodes.rotateTitle', { name: rotateTarget.name })}
          subtitle={t('nodes.rotateSubtitle')}
          icon={<IconKey width={17} height={17} />}
          footer={
            <>
              <Button onClick={() => setRotateTarget(null)}>{t('common.cancel')}</Button>
              <Button variant="primary" onClick={() => rotate(rotateTarget)}>{t('nodes.rotateTokenShort')}</Button>
            </>
          }
        >
          <p className="text-sm text-[var(--color-muted)]">
            {t('nodes.rotateBody')} <span className="font-medium text-[var(--color-text)]">{rotateTarget.fqdn}</span> {t('nodes.rotateBody2')}
          </p>
        </Modal>
      )}
      {enroll && <EnrollModal info={enroll} onClose={() => setEnroll(null)} />}
      <ConfirmDialog
        open={!!delNode}
        onClose={() => setDelNode(null)}
        onConfirm={remove}
        title={t('nodes.removeTitle', { name: delNode?.name ?? '' })}
        confirmText={t('nodes.removeNode')}
      >
        {t('nodes.removeBody')}
      </ConfirmDialog>
    </div>
  );
}

function NodeCard({ node: n, canManage, latestAgent, onUpdateAgent, onRotate, onRemove }: {
  node: Node; canManage: boolean; latestAgent: string;
  onUpdateAgent: () => void; onRotate: () => void; onRemove: () => void;
}) {
  const { t } = useTranslation();
  const diskPct = n.disk_bytes ? Math.min(100, ((n.disk_used_bytes ?? 0) / n.disk_bytes) * 100) : 0;
  const [hist, setHist] = useState<{ cpu: number[]; mem: number[] } | null>(null);

  // Poll rolling metrics for online nodes (heartbeat arrives every ~15s).
  useEffect(() => {
    if (n.status !== 'online') { setHist(null); return; }
    let dead = false;
    const poll = () => {
      api.get<{ data: { cpu_percent: number; memory_used_bytes: number; memory_bytes: number }[] }>(`/api/v1/nodes/${n.id}/stats`)
        .then((r) => {
          if (dead) return;
          setHist({
            cpu: r.data.map((s) => s.cpu_percent),
            mem: r.data.map((s) => (s.memory_bytes ? (s.memory_used_bytes / s.memory_bytes) * 100 : 0)),
          });
        })
        .catch(() => {});
    };
    poll();
    const t = setInterval(poll, 5000);
    return () => { dead = true; clearInterval(t); };
  }, [n.id, n.status]);

  const lastCpu = hist?.cpu.length ? hist.cpu[hist.cpu.length - 1] : null;
  const lastMem = hist?.mem.length ? hist.mem[hist.mem.length - 1] : null;
  return (
    <Card className="card-hover flex flex-col p-5">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${n.status === 'online' ? 'bg-[rgba(63,185,80,0.12)] text-[var(--color-ok)]' : 'bg-[var(--color-panel3)] text-[var(--color-muted)]'}`}>
            <IconNode width={20} height={20} />
          </div>
          <div className="min-w-0">
            <div className="truncate font-semibold">{n.name}</div>
            <div className="mono truncate text-xs text-[var(--color-faint)]">{n.fqdn}:{n.daemon_port}</div>
          </div>
        </div>
        <Badge tone={statusTone(n.status)}>{n.status}</Badge>
      </div>

      {/* Live metrics sparklines */}
      {hist && hist.cpu.length > 1 && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-[var(--color-panel2)]/60 p-2.5">
            <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wide text-[var(--color-faint)]">
              <span>CPU</span><span className="mono font-semibold text-[var(--color-text)]">{lastCpu!.toFixed(0)}%</span>
            </div>
            <div className="h-9"><Sparkline values={hist.cpu} color="var(--color-accent)" height={36} /></div>
          </div>
          <div className="rounded-lg bg-[var(--color-panel2)]/60 p-2.5">
            <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wide text-[var(--color-faint)]">
              <span>{t('common.memory')}</span><span className="mono font-semibold text-[var(--color-text)]">{lastMem!.toFixed(0)}%</span>
            </div>
            <div className="h-9"><Sparkline values={hist.mem} color="var(--color-purple)" height={36} /></div>
          </div>
        </div>
      )}

      {/* Resource meters */}
      <div className="mt-4 space-y-2.5">
        <Meter icon={<IconHardDrive width={13} height={13} />} label={t('common.disk')}
          display={n.disk_bytes ? `${formatBytes(n.disk_used_bytes ?? 0)} / ${formatBytes(n.disk_bytes)}` : '·'}
          pct={diskPct} />
        <div className="grid grid-cols-3 gap-2 text-center">
          <Mini icon={<IconCpu width={14} height={14} />} label={t('common.cpu')} value={n.cpu_cores ? `${n.cpu_cores}` : '·'} sub={t('nodes.cores')} />
          <Mini icon={<IconMemory width={14} height={14} />} label={t('common.ram')} value={n.memory_bytes ? formatBytes(n.memory_bytes) : '·'} />
          <Mini icon={<IconServer width={14} height={14} />} label={t('common.servers')} value={String(n.server_count)} />
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-[var(--color-border-soft)] pt-3 text-xs text-[var(--color-faint)]">
        <span className="flex items-center gap-1.5">
          <IconClock width={12} height={12} />
          {n.last_seen_at ? t('nodes.lastSeen', { time: fmtTime(n.last_seen_at) }) : t('nodes.neverConnected')}
        </span>
        {n.os && <span className="mono">{n.os}/{n.arch} · agent {n.agent_version || '?'}</span>}
      </div>

      {canManage && (
        <div className="mt-3 flex gap-1.5">
          {n.status === 'online' && n.agent_version && latestAgent &&
            compareVersions(n.agent_version, latestAgent) < 0 && (
            <Button variant="ghost" className="btn-sm" onClick={onUpdateAgent}>
              <IconDownload width={13} height={13} />{t('nodes.updateAgent')} → v{latestAgent}
            </Button>
          )}
          <Button variant="ghost" className="btn-sm" onClick={onRotate}><IconRefresh width={13} height={13} />{t('nodes.rotateToken')}</Button>
          <Button variant="ghost" className="btn-sm ml-auto text-[var(--color-danger)]" onClick={onRemove}><IconTrash width={13} height={13} />{t('common.remove')}</Button>
        </div>
      )}
    </Card>
  );
}

function Meter({ icon, label, display, pct }: { icon: React.ReactNode; label: string; display: string; pct: number }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="flex items-center gap-1.5 text-[var(--color-muted)]">{icon}{label}</span>
        <span className="mono text-[var(--color-faint)]">{display}</span>
      </div>
      <Progress value={pct} />
    </div>
  );
}

function Mini({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg bg-[var(--color-panel2)]/60 px-2 py-1.5">
      <div className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-wide text-[var(--color-faint)]">{icon}{label}</div>
      <div className="mt-0.5 truncate text-center text-sm font-semibold">{value}{sub && <span className="text-[10px] font-normal text-[var(--color-faint)]"> {sub}</span>}</div>
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

// ---- Create node -----------------------------------------------------------

function CreateNodeModal({ onClose, onCreated }: {
  onClose: () => void;
  onCreated: (data: EnrollInfo) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [fqdn, setFqdn] = useState('');
  const [port, setPort] = useState('8081');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.post<{ data: { id: string; name: string; agent_token: string; connect_url: string; data_dir_hint: string } }>(
        '/api/v1/nodes', { name, fqdn, daemon_port: parseInt(port, 10) || 8081 });
      onCreated({ id: r.data.id, name: r.data.name, token: r.data.agent_token, url: r.data.connect_url, dataDir: r.data.data_dir_hint });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('nodes.createFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open onClose={onClose} title={t('nodes.addNodeTitle')}
      subtitle={t('nodes.addNodeSubtitle')}
      icon={<IconNode width={17} height={17} />}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="create-node-form" variant="primary" disabled={busy}>{busy ? t('common.creating') : t('nodes.createNode')}</Button>
        </>
      }
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form id="create-node-form" onSubmit={submit} className="space-y-3.5">
        <Field label={t('nodes.nameLabel')} hint={t('nodes.nameHint')}>
          <Input placeholder={t('nodes.namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </Field>
        <Field label={t('nodes.hostnameLabel')}>
          <Input placeholder="203.0.113.10" value={fqdn} onChange={(e) => setFqdn(e.target.value)} required />
        </Field>
        <Field label={t('nodes.portLabel')} hint={t('nodes.portHint')}>
          <Input type="number" value={port} onChange={(e) => setPort(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

// ---- Enrollment ------------------------------------------------------------

function EnrollModal({ info, onClose }: { info: EnrollInfo; onClose: () => void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'binary' | 'docker' | 'systemd'>('binary');
  const connectUrl = info.url || 'wss://YOUR-PANEL/api/v1/agent/connect';
  const dataDir = info.dataDir || '/var/lib/nex';
  const binaryCmd = `nex-agent --api ${connectUrl} --node-id ${info.id} --token ${info.token} --data-dir ${dataDir}`;
  const systemdUnit = `[Unit]
Description=NexMCPanel Node Agent
After=network-online.target docker.service
Wants=network-online.target

[Service]
ExecStart=/opt/nex/bin/nex-agent --api ${connectUrl} --node-id ${info.id} --token ${info.token} --data-dir ${dataDir}
Restart=always
RestartSec=5
User=nex

[Install]
WantedBy=multi-user.target`;
  const dockerCmd = `docker run -d --name nex-agent --restart unless-stopped \\
  -v /var/run/docker.sock:/var/run/docker.sock \\
  -v ${dataDir}:/data \\
  nex-agent --api ${connectUrl} --node-id ${info.id} --token ${info.token} --data-dir /data`;

  const installScript = `#!/usr/bin/env bash
# NexMCPanel node bootstrap for Debian/Ubuntu
# Run as root on the machine that will host Minecraft servers.
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io curl ca-certificates

id nex &>/dev/null || useradd -r -s /usr/sbin/nologin -d ${dataDir} nex

# Install the nex-agent binary (build it first: go build -o nex-agent ./cmd/nex-agent)
# and place it next to this script, or edit AGENT_BIN below.
AGENT_BIN="\${AGENT_BIN:-$PWD/nex-agent}"
mkdir -p /opt/nex/bin
install -m 0755 "$AGENT_BIN" /opt/nex/bin/nex-agent
# The agent swaps its own binary during self-updates, so it must own the dir.
chown nex:nex /opt/nex/bin /opt/nex/bin/nex-agent

mkdir -p ${dataDir}
chown -R nex:nex ${dataDir}

cat > /etc/systemd/system/nex-agent.service <<'UNIT'
[Unit]
Description=NexMCPanel Node Agent
After=network-online.target docker.service
Wants=network-online.target

[Service]
ExecStart=/opt/nex/bin/nex-agent --api ${connectUrl} --node-id ${info.id} --token ${info.token} --data-dir ${dataDir}
Restart=always
RestartSec=5
User=nex

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now nex-agent
systemctl status nex-agent --no-pager || true
echo "NexMCPanel agent installed and started."
`;

  const downloadScript = () => {
    const blob = new Blob([installScript], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexmc-node-${info.name}.sh`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal
      open onClose={onClose} title={t('nodes.enrollTitle', { name: info.name })}
      subtitle={t('nodes.enrollSubtitle')}
      icon={<IconKey width={17} height={17} />}
      wide
      footer={
        <>
          <Button onClick={downloadScript}><IconDownload width={15} height={15} />{t('nodes.downloadScript')}</Button>
          <Button variant="primary" onClick={onClose}><IconCheck width={15} height={15} />{t('common.done')}</Button>
        </>
      }
    >
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-[rgba(210,153,34,0.3)] bg-[rgba(210,153,34,0.07)] p-3.5">
        <IconKey width={18} height={18} className="mt-0.5 shrink-0 text-[var(--color-warn)]" />
        <div className="text-sm">
          <div className="font-semibold text-[var(--color-warn)]">{t('nodes.tokenOnce')}</div>
          <div className="mono mt-1.5 flex items-center gap-2 break-all rounded-md bg-black/30 px-2.5 py-1.5 text-xs text-[var(--color-ok)]">
            {info.token}
            <CopyButton text={info.token} />
          </div>
        </div>
      </div>

      <p className="mb-3 text-sm text-[var(--color-muted)]">
        {t('nodes.installAgent')}
      </p>

      <div className="mb-3 flex gap-1 rounded-lg border border-[var(--color-border)] p-0.5 w-fit">
        {([['binary', t('nodes.tabBinary')], ['docker', 'Docker'], ['systemd', 'Systemd']] as const).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)}
            className={`rounded-md px-3 py-1 text-xs font-medium ${tab === id ? 'bg-[var(--color-panel3)] text-[var(--color-text)]' : 'text-[var(--color-muted)]'}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="relative">
        <pre className="mono overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[#070a0f] p-4 text-[12px] leading-relaxed text-[var(--color-ok)]">
          {tab === 'binary' ? binaryCmd : tab === 'docker' ? dockerCmd : systemdUnit}
        </pre>
        <div className="absolute right-2 top-2">
          <CopyButton text={tab === 'binary' ? binaryCmd : tab === 'docker' ? dockerCmd : systemdUnit} label="" />
        </div>
      </div>

      <div className="mt-3 flex items-start gap-2 text-xs text-[var(--color-faint)]">
        <IconTerminal width={14} height={14} className="mt-0.5 shrink-0" />
        {tab === 'systemd' && <span>{t('nodes.systemdHint')}</span>}
        {tab === 'docker' && <span>{t('nodes.dockerHint')}</span>}
        {tab === 'binary' && <span>{t('nodes.binaryHint')}</span>}
      </div>

    </Modal>
  );
}
