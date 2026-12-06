import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, Empty, ErrorBox, PageHeader } from '../components/ui';
import { useToast } from '../components/Toast';

interface UpdateComponent {
  available: boolean;
  size?: number;
  sha256?: string;
  backup_available?: boolean;
}
interface UpdatesStatus {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  released_at?: string;
  notes?: string;
  error?: string;
  components?: Record<string, UpdateComponent>;
}

const COMPONENT_LABELS: Record<string, string> = {
  'nex-api': 'API',
  'nex-agent': 'Node Agent (this host)',
  panel: 'Panel UI',
};

export default function Updates() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useState<UpdatesStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = () => {
    api.get<{ data: UpdatesStatus }>('/api/v1/updates')
      .then((r) => setStatus(r.data))
      .catch((e) => setError(e.message));
  };
  useEffect(() => { if (me?.is_admin) load(); }, [me?.is_admin]); // eslint-disable-line react-hooks/exhaustive-deps

  if (me && !me.is_admin) {
    return (
      <div className="fade-in">
        <PageHeader title={t('updates.title')} subtitle={t('updates.subtitle')} />
        <Card><Empty title={t('users.adminRequired')} hint={t('users.adminRequiredHint')} /></Card>
      </div>
    );
  }

  const act = async (kind: 'apply' | 'rollback', component: string) => {
    setBusy(`${kind}:${component}`);
    try {
      const r = await api.post<{ data: { result: string } }>(
        `/api/v1/updates/${kind}/${component}`, {});
      toast.success(r.data.result || t('updates.done'));
      // nex-api restarts itself; give it a moment before re-polling.
      setTimeout(load, kind === 'apply' && component === 'nex-api' ? 6000 : 1500);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.actionFailed'));
    } finally {
      setBusy('');
    }
  };

  if (error) return (
    <div className="fade-in">
      <PageHeader title={t('updates.title')} subtitle={t('updates.subtitle')} />
      <Card className="max-w-2xl p-5"><ErrorBox message={error} /></Card>
    </div>
  );
  if (!status) return (
    <div className="fade-in">
      <PageHeader title={t('updates.title')} subtitle={t('updates.subtitle')} />
      <Card className="max-w-2xl p-5"><span className="text-sm text-[var(--color-muted)]">{t('common.loading')}</span></Card>
    </div>
  );

  const components = Object.entries(status.components ?? {});
  return (
    <div className="fade-in">
      <PageHeader title={t('updates.title')} subtitle={t('updates.subtitle')} />
      <div className="max-w-2xl space-y-4">
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs uppercase tracking-wide text-[var(--color-faint)]">{t('updates.installed')}</div>
              <div className="mono mt-0.5 text-lg font-semibold">v{status.current_version}</div>
            </div>
            <div className="text-right">
              <div className="text-xs uppercase tracking-wide text-[var(--color-faint)]">{t('updates.latest')}</div>
              <div className="mono mt-0.5 text-lg font-semibold">
                {status.latest_version ? `v${status.latest_version}` : '·'}
              </div>
            </div>
            <Badge tone={status.update_available ? 'warn' : 'ok'}>
              {status.update_available ? t('updates.available') : t('updates.upToDate')}
            </Badge>
          </div>
          {status.notes && <p className="mt-3 border-t border-[var(--color-border-soft)] pt-3 text-xs text-[var(--color-muted)]">{status.notes}</p>}
          {status.error && <p className="mt-3 text-xs text-[var(--color-warn)]">{status.error}</p>}
        </Card>

        {components.length > 0 && (
          <Card className="overflow-hidden">
            <div className="border-b border-[var(--color-border-soft)] px-5 py-3.5">
              <h3 className="text-sm font-semibold">{t('updates.components')}</h3>
            </div>
            <table className="w-full text-sm">
              <tbody>
                {components.map(([id, c]) => (
                  <tr key={id} className="border-b border-[var(--color-border-soft)]/60 last:border-0">
                    <td className="td">
                      <div className="font-medium">{COMPONENT_LABELS[id] ?? id}</div>
                      <div className="mono text-xs text-[var(--color-faint)]">
                        {c.available && c.size ? `${(c.size / 1048576).toFixed(1)} MB` : t('updates.notInRelease')}
                      </div>
                    </td>
                    <td className="td text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {c.backup_available && (
                          <Button variant="ghost" className="btn-sm"
                            disabled={!!busy}
                            onClick={() => act('rollback', id)}>
                            {busy === `rollback:${id}` ? t('common.loading') : t('updates.rollback')}
                          </Button>
                        )}
                        <Button variant="primary" className="btn-sm"
                          disabled={!c.available || !!busy}
                          onClick={() => act('apply', id)}>
                          {busy === `apply:${id}` ? t('updates.working') : t('updates.update')}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        <p className="text-xs text-[var(--color-faint)]">{t('updates.hint')}</p>
      </div>
    </div>
  );
}
