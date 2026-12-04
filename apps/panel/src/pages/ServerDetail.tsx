import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, wsUrl } from '../api/client';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, Select, statusTone } from '../components/ui';

interface Server {
  id: string; name: string; game: string; version: string; status: string;
  memory_mb: number; cpu_percent: number; disk_mb: number; ports: number[];
  node_id?: string; org_id: string; description: string; env: Record<string, string>;
  created_at: string;
}
interface Backup { id: string; name: string; status: string; size_bytes?: number; created_at: string; }
interface FSEntry { name: string; is_dir: boolean; size: number; modified: number; }

export default function ServerDetail() {
  const { id } = useParams<{ id: string }>();
  const [server, setServer] = useState<Server | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'console' | 'files' | 'backups' | 'settings'>('console');
  const [actionBusy, setActionBusy] = useState('');

  const load = useCallback(() => {
    api.get<{ data: Server }>(`/api/v1/servers/${id}`)
      .then((r) => setServer(r.data))
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(load, [load]);
  // Poll status while transitioning.
  useEffect(() => {
    if (!server) return;
    if (!['installing', 'starting', 'stopping'].includes(server.status)) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [server?.status, load]);

  const action = async (name: string) => {
    setActionBusy(name);
    try {
      if (name === 'delete') {
        const confirm = window.prompt(`Type the server name "${server?.name}" to confirm deletion:`);
        if (confirm !== server?.name) { setActionBusy(''); return; }
        await api.del(`/api/v1/servers/${id}?confirm=${encodeURIComponent(server!.name)}`);
        window.location.href = '/servers';
        return;
      }
      await api.post(`/api/v1/servers/${id}/${name}`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setActionBusy('');
    }
  };

  if (error) return <ErrorBox message={error} />;
  if (!server) return <Loading />;

  const canStart = ['stopped', 'crashed', 'error'].includes(server.status);
  const canStop = ['running', 'starting'].includes(server.status);
  const canRestart = ['running', 'stopped'].includes(server.status);
  const canKill = ['running', 'starting', 'stopping'].includes(server.status);
  const canDelete = !['installing', 'starting'].includes(server.status);

  return (
    <div>
      <PageHeader
        title={server.name}
        subtitle={`${server.game} · v${server.version} · ${server.memory_mb} MB · ports ${server.ports.join(', ') || '—'}`}
        actions={
          <div className="flex items-center gap-2">
            <Badge tone={statusTone(server.status)}>{server.status}</Badge>
            {canStart && <Button variant="primary" disabled={!!actionBusy} onClick={() => action('start')}>Start</Button>}
            {canStop && <Button disabled={!!actionBusy} onClick={() => action('stop')}>Stop</Button>}
            {canRestart && <Button disabled={!!actionBusy} onClick={() => action('restart')}>Restart</Button>}
            {canKill && <Button variant="danger" disabled={!!actionBusy} onClick={() => action('kill')}>Kill</Button>}
            {canDelete && <Button variant="danger" disabled={!!actionBusy} onClick={() => action('delete')}>Delete</Button>}
          </div>
        }
      />

      <div className="mb-4 flex gap-1 border-b border-[var(--color-border)]">
        {(['console', 'files', 'backups', 'settings'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm capitalize ${tab === t ? 'border-b-2 border-[var(--color-accent)] text-white' : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'}`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'console' && <ConsoleTab server={server} />}
      {tab === 'files' && <FilesTab server={server} />}
      {tab === 'backups' && <BackupsTab server={server} onChanged={load} />}
      {tab === 'settings' && <SettingsTab server={server} onSaved={load} />}
    </div>
  );
}

// ---- Console ---------------------------------------------------------------

function ConsoleTab({ server }: { server: Server }) {
  const [lines, setLines] = useState<{ ts: string; line: string }[]>([]);
  const [cmd, setCmd] = useState('');
  const [connState, setConnState] = useState<'connecting' | 'open' | 'closed' | 'error'>('connecting');
  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptsRef = useRef(0);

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
            return next.length > 2000 ? next.slice(-2000) : next;
          });
        } else if (msg.type === 'error') {
          setLines((prev) => [...prev, { ts: new Date().toLocaleTimeString(), line: `[error] ${msg.message}` }]);
        }
      } catch { /* ignore non-JSON */ }
    };
    ws.onclose = () => {
      setConnState('closed');
      // Auto-reconnect with backoff (max ~30s).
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
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [lines]);

  const send = () => {
    const line = cmd.trim();
    if (!line || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'command', line }));
    setCmd('');
  };

  const stateColor = { connecting: 'warn', open: 'ok', closed: 'muted', error: 'danger' } as const;

  return (
    <Card className="flex h-[600px] flex-col">
      <div className="flex items-center justify-between border-b border-[var(--color-border)] px-3 py-2">
        <span className="text-xs text-[var(--color-muted)]">Console — {server.name}</span>
        <Badge tone={stateColor[connState]}>{connState}</Badge>
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto bg-black/40 p-3 font-mono text-xs leading-5">
        {lines.length === 0 && <div className="text-[var(--color-muted)]">Waiting for output…</div>}
        {lines.map((l, i) => (
          <div key={i} className="whitespace-pre-wrap break-all">
            <span className="text-[var(--color-muted)]">[{l.ts}]</span> {l.line}
          </div>
        ))}
      </div>
      <div className="flex gap-2 border-t border-[var(--color-border)] p-2">
        <Input
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder={connState === 'open' ? 'Type a command…' : 'Console not connected'}
          disabled={connState !== 'open'}
          className="font-mono"
        />
        <Button variant="primary" onClick={send} disabled={connState !== 'open'}>Send</Button>
      </div>
    </Card>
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

  const loadDir = useCallback((p: string) => {
    setLoading(true);
    setError('');
    api.get<{ data: { entries: FSEntry[] } }>(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(p)}`)
      .then((r) => { setEntries(r.data.entries); setPath(p); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [server.id]);

  useEffect(() => { loadDir('.'); }, [loadDir]);

  const openFile = async (name: string) => {
    const p = path === '.' ? name : `${path}/${name}`;
    try {
      const r = await api.get<{ data: { content: string } }>(
        `/api/v1/servers/${server.id}/files?path=${encodeURIComponent(p)}&read=1`);
      const text = atob(r.data.content);
      setEditing(p);
      setEditContent(text);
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

  const deleteEntry = async (name: string) => {
    const p = path === '.' ? name : `${path}/${name}`;
    if (!window.confirm(`Delete ${p}?`)) return;
    try {
      await api.del(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(p)}`);
      loadDir(path);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  const createFolder = async () => {
    if (!newFolder.trim()) return;
    const p = path === '.' ? newFolder.trim() : `${path}/${newFolder.trim()}`;
    try {
      await api.post(`/api/v1/servers/${server.id}/files/mkdir?path=${encodeURIComponent(p)}`);
      setNewFolder('');
      loadDir(path);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create folder');
    }
  };

  const download = (name: string) => {
    const p = path === '.' ? name : `${path}/${name}`;
    window.open(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(p)}&download=1`, '_blank');
  };

  if (editing !== null) {
    return (
      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="font-mono text-sm">{editing}</span>
          <div className="flex gap-2">
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="primary" onClick={saveFile}>Save</Button>
          </div>
        </div>
        <textarea
          value={editContent}
          onChange={(e) => setEditContent(e.target.value)}
          className="h-[500px] w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] p-3 font-mono text-xs"
          spellCheck={false}
        />
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border)] p-3">
        <Button variant="ghost" onClick={() => {
          const parent = path.includes('/') ? path.split('/').slice(0, -1).join('/') || '.' : '.';
          loadDir(parent);
        }}>↑ Up</Button>
        <span className="font-mono text-sm text-[var(--color-muted)]">/{path}</span>
        <div className="ml-auto flex gap-2">
          <Input placeholder="new folder" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} className="w-36" />
          <Button onClick={createFolder}>+ Folder</Button>
        </div>
      </div>
      {error && <div className="p-3"><ErrorBox message={error} /></div>}
      {loading ? <div className="p-6"><Loading /></div> : (
        <table className="w-full text-sm">
          <tbody>
            {entries.map((e) => (
              <tr key={e.name} className="border-b border-[var(--color-border)]/50 hover:bg-[var(--color-panel2)]">
                <td className="px-4 py-2">
                  {e.is_dir ? (
                    <button className="text-[var(--color-accent)] hover:underline" onClick={() => loadDir(path === '.' ? e.name : `${path}/${e.name}`)}>
                      📁 {e.name}/
                    </button>
                  ) : (
                    <button className="hover:text-[var(--color-accent)]" onClick={() => openFile(e.name)}>{e.name}</button>
                  )}
                </td>
                <td className="px-4 py-2 text-right text-xs text-[var(--color-muted)]">
                  {e.is_dir ? '—' : formatSize(e.size)}
                </td>
                <td className="px-4 py-2 text-right">
                  <div className="flex justify-end gap-1">
                    {!e.is_dir && <Button variant="ghost" onClick={() => download(e.name)}>Download</Button>}
                    <Button variant="ghost" onClick={() => deleteEntry(e.name)}>Delete</Button>
                  </div>
                </td>
              </tr>
            ))}
            {entries.length === 0 && <tr><td className="px-4 py-8 text-center text-[var(--color-muted)]">Empty directory</td></tr>}
          </tbody>
        </table>
      )}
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

function BackupsTab({ server, onChanged }: { server: Server; onChanged: () => void }) {
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(() => {
    api.get<{ data: Backup[] }>(`/api/v1/servers/${server.id}/backups`)
      .then((r) => setBackups(r.data))
      .catch((e) => setError(e.message));
  }, [server.id]);

  useEffect(load, [load]);
  // Poll while a backup is in progress.
  useEffect(() => {
    if (!backups?.some((b) => b.status === 'creating' || b.status === 'restoring')) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [backups, load]);

  const create = async () => {
    setBusy('create');
    try {
      await api.post(`/api/v1/servers/${server.id}/backups`, {});
      load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Backup failed');
    } finally {
      setBusy('');
    }
  };

  const restore = async (b: Backup) => {
    if (!window.confirm(`Restore backup "${b.name}"? Current server files will be overwritten.`)) return;
    setBusy(b.id);
    try {
      await api.post(`/api/v1/backups/${b.id}/restore`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Restore failed');
    } finally {
      setBusy('');
    }
  };

  const remove = async (b: Backup) => {
    if (!window.confirm(`Delete backup "${b.name}"?`)) return;
    try {
      await api.del(`/api/v1/backups/${b.id}`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  if (!backups) return <Loading />;

  return (
    <Card>
      <div className="flex items-center justify-between border-b border-[var(--color-border)] p-3">
        <span className="text-sm text-[var(--color-muted)]">Backups</span>
        <Button variant="primary" onClick={create} disabled={busy === 'create'}>
          {busy === 'create' ? 'Creating…' : 'Create backup'}
        </Button>
      </div>
      {error && <div className="p-3"><ErrorBox message={error} /></div>}
      {backups.length === 0 ? (
        <Empty title="No backups" hint="Create a backup to snapshot the server's files" />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted)]">
              <th className="px-4 py-2">Name</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2">Size</th>
              <th className="px-4 py-2">Created</th>
              <th className="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.id} className="border-b border-[var(--color-border)]/50">
                <td className="px-4 py-2">{b.name}</td>
                <td className="px-4 py-2"><Badge tone={b.status === 'ready' ? 'ok' : b.status === 'failed' ? 'danger' : 'info'}>{b.status}</Badge></td>
                <td className="px-4 py-2 text-[var(--color-muted)]">{b.size_bytes ? formatSize(b.size_bytes) : '—'}</td>
                <td className="px-4 py-2 text-[var(--color-muted)]">{new Date(b.created_at).toLocaleString()}</td>
                <td className="px-4 py-2 text-right">
                  <div className="flex justify-end gap-1">
                    {b.status === 'ready' && (
                      <Button variant="ghost" disabled={!!busy} onClick={() => restore(b)}>Restore</Button>
                    )}
                    <Button variant="ghost" onClick={() => remove(b)}>Delete</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

// ---- Settings --------------------------------------------------------------

function SettingsTab({ server, onSaved }: { server: Server; onSaved: () => void }) {
  const [name, setName] = useState(server.name);
  const [description, setDescription] = useState(server.description);
  const [memory, setMemory] = useState(String(server.memory_mb));
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setMsg('');
    try {
      await api.patch(`/api/v1/servers/${server.id}`, {
        name, description, memory_mb: parseInt(memory, 10),
      });
      setMsg('Saved');
      onSaved();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="max-w-lg p-6">
      <h3 className="mb-4 text-sm font-medium">General</h3>
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-xs text-[var(--color-muted)]">Name</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-xs text-[var(--color-muted)]">Description</label>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-xs text-[var(--color-muted)]">Memory (MB)</label>
          <Input type="number" value={memory} onChange={(e) => setMemory(e.target.value)} min={128} max={65536} />
        </div>
        <div className="flex items-center gap-3 pt-2">
          <Button variant="primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
          {msg && <span className={`text-sm ${msg === 'Saved' ? 'text-[var(--color-ok)]' : 'text-[var(--color-danger)]'}`}>{msg}</span>}
        </div>
      </div>
    </Card>
  );
}
