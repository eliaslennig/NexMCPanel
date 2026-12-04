import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, Progress, Tabs, statusTone } from '../components/ui';
import { IconActivity, IconRefresh } from '../components/icons';

interface AuditEvent {
  id: string; action: string; resource_type?: string; resource_id?: string;
  user_id?: string; ip_address?: string; created_at: string;
}
interface Job {
  id: string; type: string; status: string; attempts: number; progress?: number;
  error?: string; created_at: string; finished_at?: string;
}

export default function Activity() {
  const [tab, setTab] = useState('audit');
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState('');

  const load = () => {
    api.get<{ data: AuditEvent[] }>('/api/v1/audit?limit=200')
      .then((r) => setAudit(r.data)).catch((e) => setError(e.message));
    api.get<{ data: Job[] }>('/api/v1/jobs')
      .then((r) => setJobs(r.data)).catch((e) => setError(e.message));
  };

  useEffect(load, []);
  useEffect(() => {
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="fade-in">
      <PageHeader
        title="Activity"
        subtitle="Audit log and job history"
        actions={<button onClick={load} className="btn btn-ghost btn-sm"><IconRefresh width={14} height={14} /> Refresh</button>}
      />
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'audit', label: 'Audit log', icon: <IconActivity width={14} height={14} /> },
          { id: 'jobs', label: 'Jobs', icon: <IconRefresh width={14} height={14} /> },
        ]}
      />

      {tab === 'audit' ? (
        !audit ? <Loading /> : audit.length === 0 ? <Card><Empty title="No audit events" /></Card> : (
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="th">Time</th><th className="th">Action</th>
                  <th className="th">Resource</th><th className="th">IP</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((e) => (
                  <tr key={e.id} className="hover:bg-[var(--color-panel2)]/50">
                    <td className="td whitespace-nowrap text-xs text-[var(--color-muted)]">{new Date(e.created_at).toLocaleString()}</td>
                    <td className="td mono text-xs font-medium">{e.action}</td>
                    <td className="td text-xs text-[var(--color-muted)]">{e.resource_type} {e.resource_id?.slice(0, 8)}</td>
                    <td className="td mono text-xs text-[var(--color-faint)]">{e.ip_address || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )
      ) : (
        !jobs ? <Loading /> : jobs.length === 0 ? <Card><Empty title="No jobs" hint="Server installs, backups and lifecycle actions appear here" /></Card> : (
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="th">Job</th><th className="th">Type</th><th className="th">Status</th>
                  <th className="th w-40">Progress</th><th className="th">Attempts</th><th className="th">Created</th><th className="th">Error</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="hover:bg-[var(--color-panel2)]/50">
                    <td className="td mono text-xs text-[var(--color-faint)]">{j.id.slice(0, 8)}</td>
                    <td className="td mono text-xs">{j.type}</td>
                    <td className="td"><Badge tone={statusTone(j.status)}>{j.status}</Badge></td>
                    <td className="td">
                      {typeof j.progress === 'number' && j.progress > 0 && j.progress < 100
                        ? <Progress value={j.progress} />
                        : <span className="text-xs text-[var(--color-faint)]">—</span>}
                    </td>
                    <td className="td text-xs text-[var(--color-muted)]">{j.attempts}</td>
                    <td className="td whitespace-nowrap text-xs text-[var(--color-muted)]">{new Date(j.created_at).toLocaleString()}</td>
                    <td className="td max-w-[220px] truncate text-xs text-[var(--color-danger)]">{j.error ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )
      )}
    </div>
  );
}
