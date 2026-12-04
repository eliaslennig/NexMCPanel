import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, Progress, Tabs, statusTone } from '../components/ui';
import { IconActivity, IconRefresh } from '../components/icons';
import { fmtDateTime } from '../lib/dates';

interface AuditEvent {
  id: string; action: string; resource_type?: string; resource_id?: string;
  user_id?: string; ip_address?: string; created_at: string;
}
interface Job {
  id: string; type: string; status: string; attempts: number; progress?: number;
  error?: string; created_at: string; finished_at?: string;
}

export default function Activity() {
  const { t } = useTranslation();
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
        title={t('activity.title')}
        subtitle={t('activity.subtitle')}
        actions={<button onClick={load} className="btn btn-ghost btn-sm"><IconRefresh width={14} height={14} />{t('common.refresh')}</button>}
      />
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'audit', label: t('activity.auditLog'), icon: <IconActivity width={14} height={14} /> },
          { id: 'jobs', label: 'Jobs', icon: <IconRefresh width={14} height={14} /> },
        ]}
      />

      {tab === 'audit' ? (
        !audit ? <Loading /> : audit.length === 0 ? <Card><Empty title={t('activity.noAudit')} hint={t('activity.noAuditHint')} /></Card> : (
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="th">{t('common.time')}</th><th className="th">{t('common.action')}</th>
                  <th className="th">{t('common.resource')}</th><th className="th">IP</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((e) => (
                  <tr key={e.id} className="hover:bg-[var(--color-panel2)]/50">
                    <td className="td whitespace-nowrap text-xs text-[var(--color-muted)]">{fmtDateTime(e.created_at)}</td>
                    <td className="td mono text-xs font-medium">{e.action}</td>
                    <td className="td text-xs text-[var(--color-muted)]">{e.resource_type} {e.resource_id?.slice(0, 8)}</td>
                    <td className="td mono text-xs text-[var(--color-faint)]">{e.ip_address || '·'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )
      ) : (
        !jobs ? <Loading /> : jobs.length === 0 ? <Card><Empty title={t('activity.noJobs')} hint={t('activity.noJobsHint')} /></Card> : (
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="th">{t('common.job')}</th><th className="th">{t('common.type')}</th><th className="th">{t('common.status')}</th>
                  <th className="th w-40">{t('common.progress')}</th><th className="th">{t('common.attempts')}</th><th className="th">{t('common.created')}</th><th className="th">{t('common.error')}</th>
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
                        : <span className="text-xs text-[var(--color-faint)]">·</span>}
                    </td>
                    <td className="td text-xs text-[var(--color-muted)]">{j.attempts}</td>
                    <td className="td whitespace-nowrap text-xs text-[var(--color-muted)]">{fmtDateTime(j.created_at)}</td>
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
