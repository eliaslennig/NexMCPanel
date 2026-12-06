import { useEffect, useState } from 'react';
import { useRefreshTick } from '../lib/refresh';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, ConfirmDialog, Empty, ErrorBox, PageHeader } from '../components/ui';
import { useToast } from '../components/Toast';
import { fmtDateTime } from '../lib/dates';

interface UpdateComponent {
  available: boolean;
}
interface AutoUpdateInfo {
  enabled: boolean;
  last_check?: string;
  last_result?: string;
  last_version?: string;
}
interface UpdatesStatus {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  released_at?: string;
  notes?: string;
  error?: string;
  components?: Record<string, UpdateComponent>;
  auto_update?: AutoUpdateInfo;
}

// Versions may be stamped with or without a leading "v" depending on the
// build; normalize so the UI never shows "vv…".
const fmtVer = (v: string) => `v${v.replace(/^v+/, '')}`;

const COMPONENT_LABELS: Record<string, string> = {
  'nex-api': 'API',
  'nex-agent': 'Node Agent',
  panel: 'Panel UI',
};

export default function Updates() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useState<UpdatesStatus | null>(null);
  const [error, setError] = useState('');
  const [allBusy, setAllBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const tick = useRefreshTick();

  const load = () => {
    api.get<{ data: UpdatesStatus }>('/api/v1/updates')
      .then((r) => setStatus(r.data))
      .catch((e) => setError(e.message));
  };
  useEffect(() => { if (me?.is_admin) load(); }, [me?.is_admin, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (me && !me.is_admin) {
    return (
      <div className="fade-in">
        <PageHeader title={t('updates.title')} subtitle={t('updates.subtitle')} />
        <Card><Empty title={t('users.adminRequired')} hint={t('users.adminRequiredHint')} /></Card>
      </div>
    );
  }

  // Applies every available component: agent + panel first, nex-api last
  // (it restarts the API, briefly dropping this session). Afterwards the
  // page polls until the reported version catches up.
  const applyAll = async () => {
    setConfirmAll(false);
    setAllBusy(true);
    const before = status?.current_version;
    const comps = status?.components ?? {};
    for (const id of ['nex-agent', 'panel', 'nex-api']) {
      if (!comps[id]?.available) continue;
      try {
        const r = await api.post<{ data: { result: string } }>(
          `/api/v1/updates/apply/${id}`, {});
        toast.success(`${COMPONENT_LABELS[id] ?? id}: ${r.data.result || t('updates.done')}`);
      } catch (e) {
        toast.error(`${COMPONENT_LABELS[id] ?? id}: ${e instanceof Error ? e.message : t('common.actionFailed')}`);
        break;
      }
      await new Promise((res) => setTimeout(res, id === 'nex-api' ? 8000 : 2500));
    }
    setAllBusy(false);
    // Poll until the API reports the new version (it restarts itself).
    for (let i = 0; i < 10; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      try {
        const r = await api.get<{ data: UpdatesStatus }>('/api/v1/updates');
        setStatus(r.data);
        if (r.data.current_version !== before) break;
      } catch { /* API still restarting */ }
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

  return (
    <div className="fade-in">
      <PageHeader title={t('updates.title')} subtitle={t('updates.subtitle')} />
      <div className="max-w-2xl space-y-4">
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs uppercase tracking-wide text-[var(--color-faint)]">{t('updates.installed')}</div>
              <div className="mono mt-0.5 text-lg font-semibold">{fmtVer(status.current_version)}</div>
            </div>
            <div className="text-right">
              <div className="text-xs uppercase tracking-wide text-[var(--color-faint)]">{t('updates.latest')}</div>
              <div className="mono mt-0.5 text-lg font-semibold">
                {status.latest_version ? fmtVer(status.latest_version) : '·'}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={status.update_available ? 'warn' : 'ok'}>
                {status.update_available ? t('updates.available') : t('updates.upToDate')}
              </Badge>
              {status.update_available && (
                <Button variant="primary" className="btn-sm"
                  disabled={allBusy}
                  onClick={() => setConfirmAll(true)}>
                  {allBusy ? t('updates.working') : t('updates.updateAll')}
                </Button>
              )}
            </div>
          </div>
          {status.auto_update && (
            <p className="mt-3 border-t border-[var(--color-border-soft)] pt-3 text-xs text-[var(--color-faint)]">
              {status.auto_update.enabled ? t('updates.autoOn') : t('updates.autoOff')}
              {status.auto_update.last_check
                ? ` · ${t('updates.lastCheck', { date: fmtDateTime(status.auto_update.last_check) })}`
                : ''}
              {status.auto_update.last_result ? ` · ${status.auto_update.last_result}` : ''}
            </p>
          )}
          {status.notes && <p className="mt-3 border-t border-[var(--color-border-soft)] pt-3 text-xs text-[var(--color-muted)]">{status.notes}</p>}
          {status.error && <p className="mt-3 text-xs text-[var(--color-warn)]">{status.error}</p>}
        </Card>
        <p className="text-xs text-[var(--color-faint)]">{t('updates.hint')}</p>
      </div>
      <ConfirmDialog
        open={confirmAll}
        onClose={() => setConfirmAll(false)}
        onConfirm={applyAll}
        title={t('updates.updateAllTitle')}
        confirmText={t('updates.updateAll')}
      >
        {t('updates.updateAllBody')}
      </ConfirmDialog>
    </div>
  );
}
