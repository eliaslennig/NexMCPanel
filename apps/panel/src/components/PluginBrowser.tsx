import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading } from './ui';
import { IconChevronLeft, IconDownload, IconPackage, IconRefresh, IconSearch, IconTrash } from './icons';
import { useToast } from './Toast';
import { fmtDate } from '../lib/dates';
import { useRefreshTick } from '../lib/refresh';

interface ServerLite { id: string; game: string; version: string }

interface SearchHit {
  project_id: string; title: string; description: string; icon_url: string;
  categories: string[]; downloads: number; author: string; slug: string;
}
interface Version {
  id: string; name: string; version_number: string;
  game_versions: string[]; loaders: string[]; date_published: string;
  filename: string; size: number;
}
interface InstalledFile { name: string; is_dir: boolean; size: number; dir: string }
interface PluginUpdate {
  filename: string; dir: string; project_id: string;
  current_version: string; latest_version_id: string;
  latest_version_number: string; latest_filename: string;
}

const MOD_GAMES = new Set(['fabric', 'forge', 'neoforge', 'quilt']);
const UNSUPPORTED = new Set(['java', 'bedrock']);

function formatSize(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

export default function PluginBrowser({ server }: { server: ServerLite }) {
  const { t } = useTranslation();
  const toast = useToast();
  const kind = MOD_GAMES.has(server.game) ? t('plugins.kindMod') : t('plugins.kindPlugin');
  const supported = !UNSUPPORTED.has(server.game);
  const kindKey = MOD_GAMES.has(server.game) ? 'mod' : 'plugin';

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [selected, setSelected] = useState<SearchHit | null>(null);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [versionsError, setVersionsError] = useState('');
  const [installing, setInstalling] = useState('');
  const [installed, setInstalled] = useState<InstalledFile[] | null>(null);
  const [delFile, setDelFile] = useState<InstalledFile | null>(null);
  const [updates, setUpdates] = useState<PluginUpdate[] | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updating, setUpdating] = useState('');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tick = useRefreshTick();

  const dirs = MOD_GAMES.has(server.game) ? ['mods'] : ['plugins', 'mods'];

  const loadInstalled = useCallback(() => {
    Promise.all(dirs.map((dir) =>
      api.get<{ data: { entries: { name: string; is_dir: boolean; size: number }[] } }>(
        `/api/v1/servers/${server.id}/files?path=${encodeURIComponent(dir)}`)
        .then((r) => r.data.entries.filter((e) => !e.is_dir && e.name.endsWith('.jar'))
          .map((e) => ({ ...e, dir })))
        .catch(() => [] as InstalledFile[])
    )).then((lists) => setInstalled(lists.flat())).catch(() => setInstalled([]));
  }, [server.id, dirs.join(',')]);

  useEffect(loadInstalled, [loadInstalled, tick]);

  const doSearch = useCallback((q: string) => {
    setSearching(true); setSearchError('');
    api.get<{ data: SearchHit[] }>(
      `/api/v1/modrinth/search?game=${encodeURIComponent(server.game)}&q=${encodeURIComponent(q)}`)
      .then((r) => setHits(r.data))
      .catch((e) => { setSearchError(e instanceof Error ? e.message : 'Search failed'); setHits([]); })
      .finally(() => setSearching(false));
  }, [server.game]);

  useEffect(() => {
    if (!supported) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => doSearch(query), 350);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, doSearch, supported]);

  const openProject = (h: SearchHit) => {
    setSelected(h); setVersions(null); setVersionsError('');
    api.get<{ data: Version[] }>(
      `/api/v1/modrinth/versions?game=${encodeURIComponent(server.game)}&project_id=${encodeURIComponent(h.project_id)}&mc_version=${encodeURIComponent(server.version)}`)
      .then((r) => setVersions(r.data))
      .catch((e) => setVersionsError(e instanceof Error ? e.message : 'Failed to load versions'));
  };

  const install = async (v: Version) => {
    setInstalling(v.id);
    try {
      await api.post(`/api/v1/servers/${server.id}/plugins/install`, { version_id: v.id, project_id: selected?.project_id ?? '' });
      toast.success(t('plugins.installedToast', { file: v.filename }));
      loadInstalled();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('plugins.installFailed'));
    } finally {
      setInstalling('');
    }
  };

  const checkUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const r = await api.get<{ data: PluginUpdate[] | null }>(`/api/v1/servers/${server.id}/plugins/updates`);
      const list = r.data ?? [];
      setUpdates(list);
      if (list.length === 0) toast.success(t('plugins.upToDate'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('plugins.updateCheckFailed'));
    } finally {
      setCheckingUpdates(false);
    }
  };

  const applyUpdate = async (filename?: string) => {
    setUpdating(filename ?? 'all');
    try {
      const body = filename ? { filename } : { all: true };
      const r = await api.post<{ updated?: string[]; failed?: { filename: string; error: string }[] }>(
        `/api/v1/servers/${server.id}/plugins/update`, body);
      const n = r.updated?.length ?? 0;
      if (n > 0) toast.success(t('plugins.updatedToast', { count: n }));
      if (r.failed?.length) toast.error(r.failed.map((f) => `${f.filename}: ${f.error}`).join('; '));
      setUpdates(null);
      loadInstalled();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('plugins.updateFailed'));
    } finally {
      setUpdating('');
    }
  };

  const remove = async () => {
    const f = delFile;
    if (!f) return;
    try {
      await api.del(`/api/v1/servers/${server.id}/files?path=${encodeURIComponent(`${f.dir}/${f.name}`)}`);
      toast.success(t('plugins.removedToast', { name: f.name }));
      setDelFile(null); loadInstalled();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.deleteFailed'));
    }
  };

  if (!supported) {
    return (
      <Card>
        <Empty title={t('plugins.unsupportedTitle', { kind })} hint={t('plugins.unsupportedHint')} />
      </Card>
    );
  }

  const mcLabel = server.version === 'latest' ? 'latest' : server.version;

  return (
    <div className="grid gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
      {/* Search / results column */}
      <div className="min-w-0 space-y-3">
        <Card className="p-3.5">
          <div className="input-wrap">
            <IconSearch width={14} height={14} />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('plugins.searchPlaceholder', { kind })}
              autoFocus
            />
          </div>
          <div className="mt-2 text-[10.5px] text-[var(--color-faint)]">
            {t('plugins.compatLine', { kind, game: server.game, version: mcLabel })}
          </div>
        </Card>

        <Card className="max-h-[560px] overflow-y-auto">
          {searching && !hits && <Loading label={t('plugins.searching')} />}
          {searchError && <div className="p-3"><ErrorBox message={searchError} /></div>}
          {hits && hits.length === 0 && !searching && (
            <Empty title={t('plugins.noResults')} hint={t('plugins.noResultsHint')} />
          )}
          {hits?.map((h) => (
            <button
              key={h.project_id}
              onClick={() => openProject(h)}
              className={`flex w-full items-center gap-3 border-b border-[var(--color-border-soft)] px-3.5 py-2.5 text-left transition-colors last:border-0 hover:bg-[var(--color-panel2)]/60 ${selected?.project_id === h.project_id ? 'bg-[var(--color-accent)]/10' : ''}`}
            >
              {h.icon_url ? (
                <img src={h.icon_url} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover" loading="lazy" />
              ) : (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-panel2)] text-[var(--color-faint)]">
                  <IconPackage width={15} height={15} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-[var(--color-text)]">{h.title}</div>
                <div className="truncate text-[11px] text-[var(--color-faint)]">
                  by {h.author} · {t('plugins.downloads', { count: h.downloads })}
                </div>
              </div>
            </button>
          ))}
        </Card>
      </div>

      {/* Detail column */}
      <div className="min-w-0 space-y-4">
        {selected ? (
          <Card className="overflow-hidden">
            <div className="flex items-center gap-3 border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 px-4 py-3">
              <button onClick={() => setSelected(null)} className="rounded-md p-1 text-[var(--color-muted)] hover:bg-[var(--color-panel2)] hover:text-[var(--color-text)]" title={t('plugins.backToResults')}>
                <IconChevronLeft width={15} height={15} />
              </button>
              {selected.icon_url && <img src={selected.icon_url} alt="" className="h-9 w-9 rounded-lg object-cover" />}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-[var(--color-text)]">{selected.title}</div>
                <div className="truncate text-[11.5px] text-[var(--color-faint)]">{selected.description}</div>
              </div>
              <Badge tone="accent">{kind}</Badge>
            </div>
            <div className="px-4 py-3">
              <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--color-faint)]">
                {t('plugins.versionsFor', { version: mcLabel, game: server.game })}
              </div>
              {versionsError && <ErrorBox message={versionsError} />}
              {!versions && !versionsError && <Loading label={t('plugins.loadingVersions')} />}
              {versions && versions.length === 0 && (
                <Empty title={t('plugins.noCompatible')} hint={t('plugins.noCompatibleHint', { kind, version: mcLabel })} />
              )}
              {versions && versions.length > 0 && (
                <div className="divide-y divide-[var(--color-border-soft)]">
                  {versions.slice(0, 30).map((v) => (
                    <div key={v.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12.5px] font-medium text-[var(--color-text)]">
                          {v.name} <span className="mono text-[11px] text-[var(--color-faint)]">({v.version_number})</span>
                        </div>
                        <div className="truncate text-[11px] text-[var(--color-faint)]">
                          MC {v.game_versions.slice(-3).join(', ')} · {v.loaders.join(', ')} · {formatSize(v.size)} · {fmtDate(v.date_published)}
                        </div>
                      </div>
                      <Button
                        variant="primary"
                        className="btn-sm shrink-0"
                        disabled={installing === v.id}
                        onClick={() => install(v)}
                      >
                        <IconDownload width={12} height={12} />
                        {installing === v.id ? t('plugins.installing') : t('common.install')}
                      </Button>
                    </div>
                  ))}
                  {versions.length > 30 && (
                    <div className="py-2 text-center text-[11px] text-[var(--color-faint)]">
                      Showing 30 of {versions.length} versions
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>
        ) : (
          <Card>
            <Empty
              title={t('plugins.browseTitle')}
              hint={t('plugins.browseHint', { kind, version: mcLabel, dir: MOD_GAMES.has(server.game) ? 'mods/' : 'plugins/' })}
            />
          </Card>
        )}

        {/* Installed files */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 px-4 py-2.5">
            <span className="text-[12.5px] font-medium">{t('plugins.installedTitle', { kind })}</span>
            <div className="flex items-center gap-2">
              {updates && updates.length > 0 && (
                <Button variant="primary" className="btn-sm" disabled={!!updating} onClick={() => applyUpdate()}>
                  {updating === 'all' ? t('plugins.updating') : t('plugins.updateAll', { count: updates.length })}
                </Button>
              )}
              <Button variant="ghost" className="btn-sm" disabled={checkingUpdates} onClick={checkUpdates}>
                {checkingUpdates ? t('plugins.checkingUpdates') : t('plugins.checkUpdates')}
              </Button>
              <button onClick={loadInstalled} className="text-[var(--color-faint)] hover:text-[var(--color-text)]" title={t('common.refresh')}>
                <IconRefresh width={13} height={13} />
              </button>
            </div>
          </div>
          {!installed ? <Loading /> : installed.length === 0 ? (
            <Empty title={t('plugins.nothingInstalled')} hint={t('plugins.nothingInstalledHint', { dirs: dirs.join(' or ') })} />
          ) : (
            <div className="divide-y divide-[var(--color-border-soft)]">
              {installed.map((f) => {
                const upd = updates?.find((u) => u.filename === f.name && u.dir === f.dir);
                return (
                <div key={`${f.dir}/${f.name}`} className="flex items-center gap-3 px-4 py-2">
                  <IconPackage width={14} height={14} className="shrink-0 text-[var(--color-faint)]" />
                  <div className="min-w-0 flex-1">
                    <div className="mono truncate text-[12px] text-[var(--color-text)]">{f.name}</div>
                    <div className="text-[10.5px] text-[var(--color-faint)]">
                      {f.dir}/ · {formatSize(f.size)}
                      {upd && <span className="ml-1.5 text-[var(--color-accent)]">→ {upd.latest_version_number}</span>}
                    </div>
                  </div>
                  {upd && (
                    <Button variant="ghost" className="btn-sm" disabled={!!updating} onClick={() => applyUpdate(f.name)}>
                      {updating === f.name ? t('plugins.updating') : t('plugins.update')}
                    </Button>
                  )}
                  <Button variant="ghost" className="btn-sm text-[var(--color-danger)]" onClick={() => setDelFile(f)}>
                    <IconTrash width={12} height={12} />
                  </Button>
                </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Delete confirm */}
      {delFile && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onClick={() => setDelFile(null)}>
          <div className="w-[min(420px,100%)] rounded-2xl border border-[var(--color-border)] bg-[var(--color-panel)] p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[15px] font-semibold text-[var(--color-text)]">{t('plugins.removeTitle', { name: delFile.name })}</h3>
            <p className="mt-1.5 text-[12.5px] text-[var(--color-muted)]">{t('plugins.removeBody', { dir: delFile.dir })}</p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDelFile(null)}>{t('common.cancel')}</Button>
              <Button variant="primary" className="!bg-[var(--color-danger)]" onClick={remove}>{t('common.remove')}</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
