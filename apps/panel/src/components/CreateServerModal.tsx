import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();
  const [templates, setTemplates] = useState<ServerTemplate[]>([]);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [version, setVersion] = useState('');
  const [versions, setVersions] = useState<string[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [nodeId, setNodeId] = useState('');
  const [memUnit, setMemUnit] = useState<'MB' | 'GB'>('MB');
  const [memMin, setMemMin] = useState('');
  const [memMax, setMemMax] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ data: ServerTemplate[] }>('/api/v1/templates').then((r) => {
      const sorted = sortTemplates(r.data);
      setTemplates(sorted);
      const pre = initialGame ? sorted.find((t) => t.game === initialGame) : sorted[0];
      if (pre) { setTemplateId(pre.id); applyMemoryDefaults(pre.memory_mb); }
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

  const memToDisplay = (mb: number) => (memUnit === 'GB' ? mb / 1024 : mb);
  const displayToMB = (v: string) => {
    const n = parseFloat(v);
    if (!n || n <= 0) return 0;
    return memUnit === 'GB' ? Math.round(n * 1024) : Math.round(n);
  };
  const applyMemoryDefaults = (maxMB: number) => {
    setMemMax(String(memToDisplay(maxMB)));
    setMemMin(String(memToDisplay(Math.floor(maxMB / 2))));
  };
  const pickType = (id: string) => {
    setTemplateId(id);
    const t = templates.find((x) => x.id === id);
    if (t) applyMemoryDefaults(t.memory_mb);
  };
  const switchUnit = (u: 'MB' | 'GB') => {
    if (u === memUnit) return;
    // Convert the currently entered values into the new unit.
    const factor = u === 'GB' ? 1 / 1024 : 1024;
    const conv = (v: string) => {
      const n = parseFloat(v);
      return n > 0 ? String(Math.round(n * factor * 100) / 100) : '';
    };
    setMemMin(conv(memMin));
    setMemMax(conv(memMax));
    setMemUnit(u);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/v1/servers', {
        name, template_id: templateId, version,
        node_id: nodeId,
        memory_mb: displayToMB(memMax) || undefined,
        memory_min_mb: displayToMB(memMin) || undefined,
      });
      onCreated(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('create.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open onClose={onClose} wide
      title={t('create.title')}
      subtitle={t('create.subtitle')}
      icon={<IconGamepad width={18} height={18} />}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="create-server-form" variant="primary" disabled={busy || !nodeId || !name.trim() || !templateId}>
            {busy ? t('common.creating') : t('common.createServer')}
          </Button>
        </>
      }
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form id="create-server-form" onSubmit={submit} className="space-y-5">
        <Field label={t('create.serverType')}>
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

        <Field label={t('create.serverName')}>
          <Input placeholder={t('create.namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label={t('create.version')} hint={versionsLoading ? t('create.loadingVersions') : undefined}>
            {versions.length > 0 ? (
              <Select value={version} onChange={(e) => setVersion(e.target.value)}>
                <option value="">{t('create.latest', { version: tpl?.version ?? t('create.defaultVersion') })}</option>
                {versions.map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            ) : (
              <Input placeholder={tpl?.version ?? 'latest'} value={version} onChange={(e) => setVersion(e.target.value)} />
            )}
          </Field>
          <Field label={t('create.node')}>
            <Select value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
              {nodes.map((n) => <option key={n.id} value={n.id}>{n.name} ({n.status})</option>)}
            </Select>
          </Field>
        </div>
        {nodes.length === 0 && (
          <p className="-mt-2 text-xs text-[var(--color-danger)]">
            {t('create.noNodes')} <Link to="/nodes" className="underline">{t('create.registerNode')}</Link>.
          </p>
        )}

        <Field label={t('create.memory')} hint={tpl ? t('create.memoryDefault', { mb: tpl.memory_mb }) : undefined}>
          <div className="flex items-center gap-2">
            <div className="flex shrink-0 rounded-lg border border-[var(--color-border)] p-0.5">
              {(['MB', 'GB'] as const).map((u) => (
                <button
                  key={u} type="button" onClick={() => switchUnit(u)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${memUnit === u ? 'bg-[var(--color-panel3)] text-[var(--color-text)]' : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'}`}
                >
                  {u}
                </button>
              ))}
            </div>
            <Input type="number" placeholder="min" value={memMin} onChange={(e) => setMemMin(e.target.value)} min={0} step={memUnit === 'GB' ? '0.5' : '128'} title={t('create.memMinTitle')} />
            <span className="shrink-0 text-xs text-[var(--color-faint)]">{t('create.memTo')}</span>
            <Input type="number" placeholder="max" value={memMax} onChange={(e) => setMemMax(e.target.value)} min={128} step={memUnit === 'GB' ? '0.5' : '128'} title={t('create.memMaxTitle')} />
            <span className="shrink-0 text-xs text-[var(--color-faint)]">{memUnit}</span>
          </div>
        </Field>
        <Field label={t('common.ports')}>
          <div className="flex h-[34px] items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-soft)] px-3 text-sm text-[var(--color-muted)]">
            {tpl ? `TCP ${tpl.default_port}${tpl.udp_ports?.length ? ` · UDP ${tpl.udp_ports.join(', ')}` : ''}` : t('create.portsAuto')}
          </div>
        </Field>
      </form>
    </Modal>
  );
}
