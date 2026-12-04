import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, statusTone } from '../components/ui';

interface Node {
  id: string; name: string; fqdn: string; daemon_port: number; status: string;
  agent_version?: string; os?: string; arch?: string; cpu_cores?: number;
  memory_bytes?: number; disk_bytes?: number; disk_used_bytes?: number;
  server_count: number; last_seen_at?: string; org_id?: string;
}

export default function Nodes() {
  const { me } = useAuth();
  const [nodes, setNodes] = useState<Node[] | null>(null);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [enroll, setEnroll] = useState<{ name: string; token: string; url: string; dataDir: string } | null>(null);
  const canManage = me?.is_admin || me?.organizations?.some((o) => ['owner', 'admin'].includes(o.role));

  const load = () => {
    api.get<{ data: Node[] }>('/api/v1/nodes').then((r) => setNodes(r.data)).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const remove = async (n: Node) => {
    if (!window.confirm(`Remove node "${n.name}"?`)) return;
    try {
      await api.del(`/api/v1/nodes/${n.id}`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  const rotate = async (n: Node) => {
    try {
      const r = await api.post<{ data: { agent_token: string } }>(`/api/v1/nodes/${n.id}/token`);
      setEnroll({ name: n.name, token: r.data.agent_token, url: '', dataDir: '' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Rotate failed');
    }
  };

  return (
    <div>
      <PageHeader
        title="Nodes"
        subtitle="Machines running the NEX agent"
        actions={canManage ? <Button variant="primary" onClick={() => setShowCreate(true)}>Add node</Button> : undefined}
      />
      {error && <ErrorBox message={error} />}
      {!nodes ? <Loading /> : nodes.length === 0 ? (
        <Card><Empty title="No nodes" hint="Add a hosting machine to run game servers" /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {nodes.map((n) => (
            <Card key={n.id} className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-medium">{n.name}</div>
                  <div className="text-xs text-[var(--color-muted)]">{n.fqdn}:{n.daemon_port}</div>
                </div>
                <Badge tone={n.status === 'online' ? 'ok' : n.status === 'pending' ? 'warn' : 'muted'}>{n.status}</Badge>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-[var(--color-muted)]">
                <span>OS: {n.os ? `${n.os}/${n.arch}` : '—'}</span>
                <span>Agent: {n.agent_version || '—'}</span>
                <span>CPU: {n.cpu_cores ? `${n.cpu_cores} cores` : '—'}</span>
                <span>RAM: {n.memory_bytes ? formatBytes(n.memory_bytes) : '—'}</span>
                <span>Disk: {n.disk_bytes ? `${formatBytes(n.disk_used_bytes ?? 0)} / ${formatBytes(n.disk_bytes)}` : '—'}</span>
                <span>Servers: {n.server_count}</span>
              </div>
              {n.last_seen_at && <div className="mt-2 text-xs text-[var(--color-muted)]">Last seen {new Date(n.last_seen_at).toLocaleString()}</div>}
              {canManage && (
                <div className="mt-3 flex gap-2">
                  <Button variant="ghost" onClick={() => rotate(n)}>Rotate token</Button>
                  <Button variant="danger" onClick={() => remove(n)}>Remove</Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      {showCreate && me?.organizations?.[0] && (
        <CreateNodeModal
          orgId={me.organizations[0].id}
          onClose={() => setShowCreate(false)}
          onCreated={(data) => { setShowCreate(false); setEnroll(data); load(); }}
        />
      )}
      {enroll && <EnrollModal info={enroll} onClose={() => setEnroll(null)} />}
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

function CreateNodeModal({ orgId, onClose, onCreated }: {
  orgId: string;
  onClose: () => void;
  onCreated: (data: { name: string; token: string; url: string; dataDir: string }) => void;
}) {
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
      const r = await api.post<{ data: { name: string; agent_token: string; connect_url: string; data_dir_hint: string } }>(
        '/api/v1/nodes', { name, org_id: orgId, fqdn, daemon_port: parseInt(port, 10) || 8081 });
      onCreated({ name: r.data.name, token: r.data.agent_token, url: r.data.connect_url, dataDir: r.data.data_dir_hint });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create node');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <Card className="w-full max-w-md p-6">
        <div onClick={(e) => e.stopPropagation()}>
          <h2 className="mb-4 text-lg font-semibold">Add node</h2>
          {error && <div className="mb-4"><ErrorBox message={error} /></div>}
          <form onSubmit={submit} className="space-y-3">
            <Input placeholder="Node name" value={name} onChange={(e) => setName(e.target.value)} required />
            <Input placeholder="Hostname or IP" value={fqdn} onChange={(e) => setFqdn(e.target.value)} required />
            <Input type="number" placeholder="Agent port (unused by agent; informational)" value={port} onChange={(e) => setPort(e.target.value)} />
            <div className="flex justify-end gap-2 pt-2">
              <Button onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Creating…' : 'Create'}</Button>
            </div>
          </form>
        </div>
      </Card>
    </div>
  );
}

function EnrollModal({ info, onClose }: { info: { name: string; token: string; url: string; dataDir: string }; onClose: () => void }) {
  const cmd = `nex-agent --api ${info.url || 'wss://<panel>/api/v1/agent/connect'} --node-id <NODE_ID> --token ${info.token} --data-dir ${info.dataDir || '/var/lib/nex'}`;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <Card className="w-full max-w-lg p-6">
        <div onClick={(e) => e.stopPropagation()}>
          <h2 className="mb-2 text-lg font-semibold">Node created: {info.name}</h2>
          <p className="mb-3 text-sm text-[var(--color-muted)]">
            Save this token now — it is shown only once. Install the agent on the node and run:
          </p>
          <pre className="overflow-x-auto rounded-md bg-black/40 p-3 text-xs text-[var(--color-ok)]">{cmd}</pre>
          <p className="mt-3 text-xs text-[var(--color-muted)]">
            Replace &lt;NODE_ID&gt; with the node's ID (visible in the node list URL or API). See docs/agent-install.md for the systemd unit.
          </p>
          <div className="mt-4 flex justify-end">
            <Button variant="primary" onClick={onClose}>Done</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
