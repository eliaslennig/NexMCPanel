import { useEffect, useMemo, useState } from 'react';
import { useRefreshTick } from '../lib/refresh';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, statusTone } from '../components/ui';
import { IconChevronRight, IconNetwork, IconRefresh, IconServer } from '../components/icons';
import { GameIcon } from '../components/GameIcon';

interface Server {
  id: string; name: string; game: string; version: string; status: string;
  memory_mb: number; ports: number[]; node_id?: string;
  network?: string; description?: string; created_at: string;
}

// Proxy-type servers form the front of a network; everything else is a backend.
const PROXY_GAMES = new Set(['velocity', 'waterfall', 'bungeecord', 'travertine']);

export default function Networks() {
  const { t } = useTranslation();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [error, setError] = useState('');
  const tick = useRefreshTick();

  const load = () => {
    api.get<{ data: Server[] }>('/api/v1/servers')
      .then((r) => setServers(r.data))
      .catch((e) => setError(e.message));
  };
  useEffect(load, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    const map = new Map<string, Server[]>();
    for (const s of servers ?? []) {
      const net = (s.network ?? '').trim();
      if (!net) continue;
      const list = map.get(net) ?? [];
      list.push(s);
      map.set(net, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [servers]);

  const ungrouped = useMemo(
    () => (servers ?? []).filter((s) => !(s.network ?? '').trim()),
    [servers]
  );

  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!servers) return <div className="p-6"><Loading /></div>;

  return (
    <div className="fade-in space-y-6">
      <PageHeader
        title={t('networks.title')}
        subtitle={t('networks.subtitle')}
        actions={
          <button onClick={load} className="rounded-lg border border-[var(--color-border)] p-2 text-[var(--color-muted)] hover:text-[var(--color-text)]" title={t('common.refresh')}>
            <IconRefresh width={15} height={15} />
          </button>
        }
      />

      {groups.length === 0 ? (
        <Card>
          <Empty
            title={t('networks.empty')}
            hint={t('networks.emptyHint')}
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map(([name, members]) => {
            const proxies = members.filter((m) => PROXY_GAMES.has(m.game));
            const backends = members.filter((m) => !PROXY_GAMES.has(m.game));
            const online = members.filter((m) => m.status === 'running').length;
            return (
              <Card key={name} className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] bg-[var(--color-panel2)]/40 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-accent)]/15 text-[var(--color-accent)]">
                      <IconNetwork width={15} height={15} />
                    </div>
                    <div>
                      <div className="text-[13.5px] font-semibold text-[var(--color-text)]">{name}</div>
                      <div className="text-[11px] text-[var(--color-faint)]">
                        {t('networks.serverCount', { count: members.length })} · {t('networks.onlineCount', { count: online })}
                        {proxies.length > 0 && ` · ${t('networks.proxyCount', { count: proxies.length })}`}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="divide-y divide-[var(--color-border-soft)]">
                  {[...proxies, ...backends].map((s) => {
                    const isProxy = PROXY_GAMES.has(s.game);
                    return (
                      <Link
                        key={s.id}
                        to={`/servers/${s.id}`}
                        className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--color-panel2)]/50"
                      >
                        <GameIcon game={s.game} size={26} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-medium text-[var(--color-text)]">{s.name}</span>
                            {isProxy && <Badge tone="accent">{t('networks.proxy')}</Badge>}
                          </div>
                          <div className="text-[11px] text-[var(--color-faint)]">
                            {s.game} {s.version} · {s.ports.length > 0 ? `:${s.ports.join(', :')}` : 'no ports'}
                          </div>
                        </div>
                        <Badge tone={statusTone(s.status)}>{s.status}</Badge>
                        <IconChevronRight width={14} height={14} className="text-[var(--color-faint)]" />
                      </Link>
                    );
                  })}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {ungrouped.length > 0 && (
        <Card className="p-4">
          <div className="mb-2 flex items-center gap-2 text-[12px] font-medium text-[var(--color-muted)]">
            <IconServer width={13} height={13} /> {t('networks.ungrouped', { count: ungrouped.length })}
          </div>
          <div className="flex flex-wrap gap-2">
            {ungrouped.map((s) => (
              <Link key={s.id} to={`/servers/${s.id}`}
                className="flex items-center gap-2 rounded-lg border border-[var(--color-border)] px-2.5 py-1.5 text-[12px] text-[var(--color-muted)] transition-colors hover:border-[var(--color-accent)]/50 hover:text-[var(--color-text)]">
                <GameIcon game={s.game} size={16} />
                {s.name}
                <Badge tone={statusTone(s.status)}>{s.status}</Badge>
              </Link>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
