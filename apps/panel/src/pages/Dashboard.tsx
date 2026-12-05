import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api/client';
import { Badge, Button, Card, Empty, ErrorBox, PageHeader, Skeleton } from '../components/ui';
import {
  IconActivity, IconCpu, IconGamepad, IconMemory, IconNode, IconPlay, IconPlus, IconServer, IconStop,
} from '../components/icons';
import { GameIcon } from '../components/GameIcon';
import { fmtDateTime, fmtTime, loc } from '../lib/dates';

interface Dash {
  servers: { total: number; running: number; stopped: number; installing: number; unhealthy: number };
  nodes: { total: number; online: number; offline: number };
  recent_jobs: { id: string; type: string; status: string; created_at: string; server_id?: string }[];
  recent_servers: { id: string; name: string; game: string; version: string; status: string; updated_at: string }[];
  activity: { action: string; resource_id?: string; created_at: string }[];
}

function StatCard({ icon, label, value, sub, tone }: {
  icon: ReactNode; label: string; value: ReactNode; sub?: string; tone?: string;
}) {
  return (
    <Card className="card-hover relative overflow-hidden p-4">
      <div className="absolute -right-3 -top-3 opacity-[0.07]">{icon}</div>
      <div className="flex items-center gap-2 text-[var(--color-muted)]">
        <span className="text-[var(--color-accent)]">{icon}</span>
        <span className="text-[11px] font-semibold uppercase tracking-wider">{label}</span>
      </div>
      <div className={`mt-2 text-[1.7rem] font-bold leading-none tracking-tight ${tone ?? ''}`}>{value}</div>
      {sub && <div className="mt-1.5 text-xs text-[var(--color-faint)]">{sub}</div>}
    </Card>
  );
}

export default function Dashboard() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const [data, setData] = useState<Dash | null>(null);
  const [error, setError] = useState('');

  const greeting = (() => {
    const h = new Date().getHours();
    const part = h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
    const name = me?.display_name?.split(' ')[0] || me?.username || '';
    return t(`dashboard.greeting.${part}`, { name });
  })();

  const load = () => {
    api.get<{ data: Dash }>('/api/v1/dashboard')
      .then((r) => setData(r.data))
      .catch((e) => setError(e.message));
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);

  const quickAction = (serverId: string, action: 'start' | 'stop') => {
    api.post(`/api/v1/servers/${serverId}/${action}`).then(load).catch(() => {});
  };

  if (error) return <ErrorBox message={error} />;
  if (!data) {
    return (
      <div className="fade-in space-y-4">
        <Skeleton className="h-10 w-72" />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
          {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-24" />)}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-80 lg:col-span-2" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }

  const s = data.servers;
  const runningPct = s.total ? Math.round((s.running / s.total) * 100) : 0;

  return (
    <div className="fade-in">
      {/* Hero strip */}
      <div className="card relative mb-6 overflow-hidden p-6">
        <div className="absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[var(--color-accent)] opacity-[0.12] blur-3xl" />
        <div className="absolute -bottom-24 right-40 h-48 w-48 rounded-full bg-[var(--color-purple)] opacity-[0.08] blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--color-faint)]">
              {new Date().toLocaleDateString(loc(), { weekday: 'long', day: 'numeric', month: 'long' })}
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">{greeting}</h1>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              {t('dashboard.serversRunning', { running: s.running, total: s.total })}
              {s.unhealthy > 0 && <span className="text-[var(--color-danger)]"> · {t('dashboard.needAttention', { count: s.unhealthy })}</span>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/nodes"><Badge tone={data.nodes.offline ? 'warn' : 'ok'}>{t('dashboard.nodesOnline', { online: data.nodes.online, total: data.nodes.total })}</Badge></Link>
            {me?.is_admin && <Link to="/servers"><Button variant="primary"><IconPlus width={15} height={15} /> {t('common.newServer')}</Button></Link>}
          </div>
        </div>
      </div>

      <PageHeader title={t('dashboard.title')} subtitle={t('dashboard.subtitle')} />


      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <StatCard icon={<IconGamepad width={22} height={22} />} label={t('dashboard.stat.servers')} value={s.total}
          sub={t('dashboard.stat.runningSub', { running: s.running, pct: runningPct })} />
        <StatCard icon={<IconServer width={22} height={22} />} label={t('dashboard.stat.running')} value={s.running} tone="text-[var(--color-ok)]" />
        <StatCard icon={<IconActivity width={22} height={22} />} label={t('dashboard.stat.stopped')} value={s.stopped} />
        <StatCard icon={<IconCpu width={22} height={22} />} label={t('dashboard.stat.installing')} value={s.installing} tone={s.installing ? 'text-[var(--color-accent-bright)]' : ''} />
        <StatCard icon={<IconNode width={22} height={22} />} label={t('dashboard.stat.nodes')} value={`${data.nodes.online}/${data.nodes.total}`}
          sub={data.nodes.offline ? t('dashboard.nodesOffline', { count: data.nodes.offline }) : t('dashboard.nodesAllConnected')}
          tone={data.nodes.offline ? 'text-[var(--color-warn)]' : 'text-[var(--color-ok)]'} />
        <StatCard icon={<IconMemory width={22} height={22} />} label={t('dashboard.stat.unhealthy')} value={s.unhealthy}
          tone={s.unhealthy ? 'text-[var(--color-danger)]' : ''} />
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        {/* Recent servers */}
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-5 py-3.5">
            <h3 className="text-sm font-semibold">{t('dashboard.gameServers')}</h3>
            <Link to="/servers" className="text-xs font-medium text-[var(--color-accent)] hover:underline">{t('common.viewAll')}</Link>
          </div>
          {data.recent_servers.length === 0 ? (
            <Empty title={t('dashboard.emptyServers')}
              hint={t('dashboard.emptyServersHint')}
              action={me?.is_admin ? <Link to="/servers"><Button variant="primary" className="btn-sm"><IconPlus width={13} height={13} />{t('common.createServer')}</Button></Link> : undefined} />
          ) : (
            <ul className="divide-y divide-[var(--color-border-soft)]">
              {data.recent_servers.map((srv) => (
                <li key={srv.id} className="group flex items-center">
                  <Link to={`/servers/${srv.id}`} className="flex min-w-0 flex-1 items-center gap-3 px-5 py-3 transition-colors hover:bg-[var(--color-panel2)]/60">
                    <GameIcon game={srv.game} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{srv.name}</div>
                      <div className="text-xs text-[var(--color-faint)]">{srv.game} · v{srv.version}</div>
                    </div>
                    <Badge tone={srv.status === 'running' ? 'ok' : srv.status === 'stopped' ? 'muted' : srv.status === 'error' || srv.status === 'crashed' ? 'danger' : 'info'}>
                      {srv.status}
                    </Badge>
                    <span className="hidden w-28 text-right text-xs text-[var(--color-faint)] sm:block">
                      {fmtDateTime(srv.updated_at)}
                    </span>
                  </Link>
                  <div className="flex shrink-0 gap-1 pr-4 opacity-0 transition-opacity group-hover:opacity-100">
                    {['stopped', 'crashed', 'error'].includes(srv.status) && (
                      <button title={t('common.start')} onClick={(e) => { e.preventDefault(); e.stopPropagation(); quickAction(srv.id, 'start'); }}
                        className="rounded-md p-1.5 text-[var(--color-ok)] hover:bg-[rgba(63,185,80,0.12)]"><IconPlay width={14} height={14} /></button>
                    )}
                    {['running', 'starting'].includes(srv.status) && (
                      <button title={t('common.stop')} onClick={(e) => { e.preventDefault(); e.stopPropagation(); quickAction(srv.id, 'stop'); }}
                        className="rounded-md p-1.5 text-[var(--color-warn)] hover:bg-[rgba(210,153,34,0.12)]"><IconStop width={14} height={14} /></button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Activity feed */}
        <Card>
          <div className="flex items-center gap-2 border-b border-[var(--color-border-soft)] px-5 py-3.5">
            <IconActivity width={15} height={15} className="text-[var(--color-accent)]" />
            <h3 className="text-sm font-semibold">{t('dashboard.recentActivity')}</h3>
          </div>
          {data.activity.length === 0 ? (
            <Empty title={t('dashboard.noActivity')} />
          ) : (
            <ul className="max-h-[380px] divide-y divide-[var(--color-border-soft)] overflow-y-auto">
              {data.activity.slice(0, 15).map((e, i) => (
                <li key={i} className="flex items-center justify-between gap-3 px-5 py-2.5">
                  <div className="min-w-0">
                    <div className="mono truncate text-xs font-medium">{e.action}</div>
                    {e.resource_id && <div className="mono truncate text-[10px] text-[var(--color-faint)]">{e.resource_id}</div>}
                  </div>
                  <span className="shrink-0 text-[11px] text-[var(--color-faint)]">{fmtTime(e.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Recent jobs */}
      <Card className="mt-4">
        <div className="border-b border-[var(--color-border-soft)] px-5 py-3.5">
          <h3 className="text-sm font-semibold">{t('dashboard.recentJobs')}</h3>
        </div>
        {data.recent_jobs.length === 0 ? (
          <Empty title={t('dashboard.noJobs')} hint={t('dashboard.noJobsHint')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="th">{t('common.job')}</th>
                  <th className="th">{t('common.type')}</th>
                  <th className="th">{t('common.status')}</th>
                  <th className="th">{t('common.created')}</th>
                </tr>
              </thead>
              <tbody>
                {data.recent_jobs.slice(0, 8).map((j) => (
                  <tr key={j.id} className="hover:bg-[var(--color-panel2)]/50">
                    <td className="td mono text-xs text-[var(--color-faint)]">{j.id.slice(0, 8)}</td>
                    <td className="td mono text-xs">{j.type}</td>
                    <td className="td"><Badge tone={j.status === 'succeeded' ? 'ok' : j.status === 'failed' ? 'danger' : 'info'}>{j.status}</Badge></td>
                    <td className="td text-xs text-[var(--color-muted)]">{fmtDateTime(j.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
