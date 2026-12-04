import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Card, Empty, ErrorBox, Loading, PageHeader } from '../components/ui';

interface AuditEvent {
  id: string; action: string; resource_type?: string; resource_id?: string;
  user_id?: string; ip_address?: string; created_at: string;
}
interface Job {
  id: string; type: string; status: string; attempts: number;
  error?: string; created_at: string; finished_at?: string;
}

export default function Activity() {
  const [tab, setTab] = useState<'audit' | 'jobs'>('audit');
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ data: AuditEvent[] }>('/api/v1/audit?limit=100')
      .then((r) => setAudit(r.data)).catch((e) => setError(e.message));
    api.get<{ data: Job[] }>('/api/v1/jobs')
      .then((r) => setJobs(r.data)).catch((e) => setError(e.message));
  }, []);

  return (
    <div>
      <PageHeader title="Activity" subtitle="Audit log and job history" />
      {error && <ErrorBox message={error} />}
      <div className="mb-4 flex gap-1 border-b border-[var(--color-border)]">
        {(['audit', 'jobs'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm capitalize ${tab === t ? 'border-b-2 border-[var(--color-accent)] text-white' : 'text-[var(--color-muted)]'}`}>
            {t === 'audit' ? 'Audit log' : 'Jobs'}
          </button>
        ))}
      </div>

      {tab === 'audit' ? (
        !audit ? <Loading /> : audit.length === 0 ? <Card><Empty title="No audit events" /></Card> : (
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted)]">
                  <th className="px-4 py-2">Time</th>
                  <th className="px-4 py-2">Action</th>
                  <th className="px-4 py-2">Resource</th>
                  <th className="px-4 py-2">IP</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((e) => (
                  <tr key={e.id} className="border-b border-[var(--color-border)]/50">
                    <td className="px-4 py-2 text-xs text-[var(--color-muted)]">{new Date(e.created_at).toLocaleString()}</td>
                    <td className="px-4 py-2 font-mono text-xs">{e.action}</td>
                    <td className="px-4 py-2 text-xs text-[var(--color-muted)]">{e.resource_type} {e.resource_id?.slice(0, 8)}</td>
                    <td className="px-4 py-2 text-xs text-[var(--color-muted)]">{e.ip_address}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )
      ) : (
        !jobs ? <Loading /> : jobs.length === 0 ? <Card><Empty title="No jobs" /></Card> : (
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted)]">
                  <th className="px-4 py-2">Type</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Progress</th>
                  <th className="px-4 py-2">Attempts</th>
                  <th className="px-4 py-2">Created</th>
                  <th className="px-4 py-2">Error</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="border-b border-[var(--color-border)]/50">
                    <td className="px-4 py-2 font-mono text-xs">{j.type}</td>
                    <td className="px-4 py-2">{j.status}</td>
                    <td className="px-4 py-2 text-xs text-[var(--color-muted)]">{j.attempts}</td>
                    <td className="px-4 py-2 text-xs text-[var(--color-muted)]">{new Date(j.created_at).toLocaleString()}</td>
                    <td className="px-4 py-2 text-xs text-[var(--color-danger)]">{j.error ?? ''}</td>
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
