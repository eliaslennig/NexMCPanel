import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader } from '../components/ui';

interface Dash {
  servers: { total: number; running: number; stopped: number; installing: number; unhealthy: number };
  nodes: { total: number; online: number; offline: number };
  recent_jobs: { id: string; type: string; status: string; created_at: string; server_id?: string }[];
  activity: { action: string; resource_id?: string; created_at: string }[];
}

export default function Dashboard() {
  const [data, setData] = useState<Dash | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ data: Dash }>('/api/v1/dashboard')
      .then((r) => setData(r.data))
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading />;

  const stat = (label: string, value: ReactNode, tone = '') => (
    <Card className="p-4">
      <div className="text-sm text-[var(--color-muted)]">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</div>
    </Card>
  );

  return (
    <div>
      <PageHeader title="Overview" subtitle="Infrastructure at a glance" />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {stat('Total servers', data.servers.total)}
        {stat('Running', data.servers.running, 'text-[var(--color-ok)]')}
        {stat('Stopped', data.servers.stopped)}
        {stat('Unhealthy', data.servers.unhealthy, data.servers.unhealthy ? 'text-[var(--color-danger)]' : '')}
        {stat('Nodes online', `${data.nodes.online}/${data.nodes.total}`)}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-3 text-sm font-medium text-[var(--color-muted)]">Recent jobs</h3>
          {data.recent_jobs.length === 0 ? (
            <Empty title="No jobs yet" hint="Create a server to see activity" />
          ) : (
            <ul className="space-y-2">
              {data.recent_jobs.slice(0, 8).map((j) => (
                <li key={j.id} className="flex items-center justify-between text-sm">
                  <span className="font-mono text-xs">{j.type}</span>
                  <Badge tone={j.status === 'succeeded' ? 'ok' : j.status === 'failed' ? 'danger' : 'info'}>{j.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="p-4">
          <h3 className="mb-3 text-sm font-medium text-[var(--color-muted)]">Recent activity</h3>
          {data.activity.length === 0 ? (
            <Empty title="No activity yet" />
          ) : (
            <ul className="space-y-2">
              {data.activity.slice(0, 8).map((e, i) => (
                <li key={i} className="flex items-center justify-between text-sm">
                  <span className="font-mono text-xs">{e.action}</span>
                  <span className="text-xs text-[var(--color-muted)]">{new Date(e.created_at).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6">
        <Link to="/servers" className="text-sm text-[var(--color-accent)] hover:underline">
          Manage game servers →
        </Link>
      </div>
    </div>
  );
}
