import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, Select, statusTone } from '../components/ui';

interface Server {
  id: string; name: string; game: string; version: string; status: string;
  memory_mb: number; node_id?: string; org_id: string; created_at: string;
}
interface Template { id: string; name: string; version: string; game: string; memory_mb: number; }
interface Node { id: string; name: string; status: string; org_id?: string; }

export default function Servers() {
  const { me } = useAuth();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const org = me?.organizations?.[0];

  const load = () => {
    api.get<{ data: Server[] }>('/api/v1/servers')
      .then((r) => setServers(r.data))
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);

  return (
    <div>
      <PageHeader
        title="Game Servers"
        subtitle="Manage your game server instances"
        actions={org ? <Button variant="primary" onClick={() => setShowCreate(true)}>New server</Button> : undefined}
      />
      {error && <ErrorBox message={error} />}
      {!servers ? <Loading /> : servers.length === 0 ? (
        <Card><Empty title="No servers yet" hint="Create your first game server to get started" /></Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted)]">
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Game</th>
                <th className="px-4 py-3">Version</th>
                <th className="px-4 py-3">Memory</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
              </tr>
            </thead>
            <tbody>
              {servers.map((s) => (
                <tr key={s.id} className="border-b border-[var(--color-border)]/50 hover:bg-[var(--color-panel2)]">
                  <td className="px-4 py-3">
                    <Link to={`/servers/${s.id}`} className="font-medium text-[var(--color-accent)] hover:underline">
                      {s.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-[var(--color-muted)]">{s.game}</td>
                  <td className="px-4 py-3 text-[var(--color-muted)]">{s.version}</td>
                  <td className="px-4 py-3 text-[var(--color-muted)]">{s.memory_mb} MB</td>
                  <td className="px-4 py-3"><Badge tone={statusTone(s.status)}>{s.status}</Badge></td>
                  <td className="px-4 py-3 text-[var(--color-muted)]">{new Date(s.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {showCreate && org && (
        <CreateServerModal
          orgId={org.id}
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); load(); }}
        />
      )}
    </div>
  );
}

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <Card className="w-full max-w-md p-6" >
        <div onClick={(e) => e.stopPropagation()}>
          <h2 className="mb-4 text-lg font-semibold">Create game server</h2>
          {error && <div className="mb-4"><ErrorBox message={error} /></div>}
          <form onSubmit={submit} className="space-y-3">
            <Input placeholder="Server name" value={name} onChange={(e) => setName(e.target.value)} required />
            <div>
              <label className="mb-1 block text-xs text-[var(--color-muted)]">Template</label>
              <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.version})</option>)}
              </Select>
            </div>
            <Input placeholder="Version (blank = template default)" value={version} onChange={(e) => setVersion(e.target.value)} />
            <div>
              <label className="mb-1 block text-xs text-[var(--color-muted)]">Node</label>
              <Select value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
                {nodes.map((n) => <option key={n.id} value={n.id}>{n.name} ({n.status})</option>)}
              </Select>
              {nodes.length === 0 && <p className="mt-1 text-xs text-[var(--color-danger)]">No nodes available — register one first.</p>}
            </div>
            <Input type="number" placeholder="Memory (MB)" value={memory} onChange={(e) => setMemory(e.target.value)} min={128} max={65536} />
            <div className="flex justify-end gap-2 pt-2">
              <Button onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy || !nodeId}>{busy ? 'Creating…' : 'Create'}</Button>
            </div>
          </form>
        </div>
      </Card>
    </div>
  );
}
