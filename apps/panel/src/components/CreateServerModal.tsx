import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { Button, ErrorBox, Field, Input, Modal, Select } from './ui';
import { IconCheck, IconGamepad, IconPlus, IconServer } from './icons';
import { GameIcon } from './GameIcon';
import { sortTemplates } from '../lib/templateOrder';

export interface ServerTemplate {
  id: string; name: string; version: string; game: string;
  memory_mb: number; default_port: number; udp_ports: number[];
}
interface Node { id: string; name: string; status: string }

// Shared create-server dialog used by the Servers page and the Server Types
// page (which preselects a type via initialGame).
export default function CreateServerModal({ onClose, onCreated, initialGame }: {
  onClose: () => void;
  onCreated: (name: string) => void;
  initialGame?: string;
}) {
  const [templates, setTemplates] = useState<ServerTemplate[]>([]);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [version, setVersion] = useState('');
  const [versions, setVersions] = useState<string[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [nodeId, setNodeId] = useState('');
  const [memory, setMemory] = useState('2048');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ data: ServerTemplate[] }>('/api/v1/templates').then((r) => {
      const sorted = sortTemplates(r.data);
      setTemplates(sorted);
      const pre = initialGame ? sorted.find((t) => t.game === initialGame) : sorted[0];
      if (pre) { setTemplateId(pre.id); setMemory(String(pre.memory_mb)); }
    }).catch((e) => setError(e.message));
    api.get<{ data: Node[] }>('/api/v1/nodes').then((r) => {
      setNodes(r.data);
      if (r.data.length) setNodeId(r.data[0].id);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tpl = templates.find((t) => t.id === templateId);

  // Load installable versions for the selected server type.
  useEffect(() => {
    if (!templateId) { setVersions([]); return; }
    setVersionsLoading(true);
    api.get<{ data: string[] }>(`/api/v1/templates/${templateId}/versions`)
      .then((r) => setVersions(r.data ?? []))
      .catch(() => setVersions([]))
      .finally(() => setVersionsLoading(false));
  }, [templateId]);

  const pickType = (id: string) => {
    setTemplateId(id);
    const t = templates.find((x) => x.id === id);
    if (t) setMemory(String(t.memory_mb));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/v1/servers', {
        name, template_id: templateId, version,
        node_id: nodeId, memory_mb: parseInt(memory, 10) || undefined,
      });
      onCreated(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create server');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open onClose={onClose} wide
      title="Create Minecraft server"
      subtitle="Pick a server type, name it and choose where it runs"
      icon={<IconGamepad width={18} height={18} />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="create-server-form" variant="primary" disabled={busy || !nodeId || !name.trim() || !templateId}>
            {busy ? 'Creating…' : 'Create server'}
          </Button>
        </>
      }
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form id="create-server-form" onSubmit={submit} className="space-y-5">
        <Field label="Server type">
          <div className="grid max-h-44 grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-5">
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => pickType(t.id)}
                className={`type-chip ${templateId === t.id ? 'selected' : ''}`}
                title={t.name}
              >
                <GameIcon game={t.game} size={30} />
                <span className="chip-name">{t.name.replace(/\s*\(.*\)\s*/, '')}</span>
              </button>
            ))}
          </div>
        </Field>

        <Field label="Server name">
          <Input placeholder="e.g. Survival World" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Version" hint={versionsLoading ? 'Loading versions…' : undefined}>
            {versions.length > 0 ? (
              <Select value={version} onChange={(e) => setVersion(e.target.value)}>
                <option value="">Latest ({tpl?.version ?? 'default'})</option>
                {versions.map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            ) : (
              <Input placeholder={tpl?.version ?? 'latest'} value={version} onChange={(e) => setVersion(e.target.value)} />
            )}
          </Field>
          <Field label="Node">
            <Select value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
              {nodes.map((n) => <option key={n.id} value={n.id}>{n.name} ({n.status})</option>)}
            </Select>
          </Field>
        </div>
        {nodes.length === 0 && (
          <p className="-mt-2 text-xs text-[var(--color-danger)]">
            No nodes available. <Link to="/nodes" className="underline">Register one first</Link>.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Memory (MB)" hint={tpl ? `default: ${tpl.memory_mb}` : undefined}>
            <Input type="number" value={memory} onChange={(e) => setMemory(e.target.value)} min={128} max={65536} />
          </Field>
          <Field label="Ports">
            <div className="flex h-[34px] items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-soft)] px-3 text-sm text-[var(--color-muted)]">
              {tpl ? `TCP ${tpl.default_port}${tpl.udp_ports?.length ? ` · UDP ${tpl.udp_ports.join(', ')}` : ''}` : 'auto'}
            </div>
          </Field>
        </div>
      </form>
    </Modal>
  );
}
