import { useEffect, useState } from 'react';
import { useRefreshTick } from '../lib/refresh';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  Badge, Button, Card, Empty, ErrorBox, Loading, PageHeader,
} from '../components/ui';
import { IconPlus } from '../components/icons';
import { GameIcon } from '../components/GameIcon';
import CreateServerModal from '../components/CreateServerModal';
import { sortTemplates } from '../lib/templateOrder';
import { useToast } from '../components/Toast';

interface Template {
  id: string; game: string; name: string; version: string; image: string;
  startup: string; default_port: number; udp_ports: number[];
  memory_mb: number; cpu_percent: number; disk_mb: number;
}

export default function Templates() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const toast = useToast();
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [error, setError] = useState('');
  const [createGame, setCreateGame] = useState<string | null>(null);
  const tick = useRefreshTick();

  useEffect(() => {
    api.get<{ data: Template[] }>('/api/v1/templates')
      .then((r) => setTemplates(sortTemplates(r.data)))
      .catch((e) => setError(e.message));
  }, [tick]);

  if (error) return <div className="fade-in"><ErrorBox message={error} /></div>;
  if (!templates) return <Loading />;

  return (
    <div className="fade-in">
      <PageHeader
        title={t('templates.title')}
        subtitle={t('templates.subtitle')}
      />
      {templates.length === 0 ? (
        <Card><Empty title={t('templates.empty')} hint={t('templates.emptyHint')} /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {templates.map((tpl) => (
            <Card key={tpl.id} className="card-hover flex flex-col p-5">
              <div className="flex items-start justify-between">
                <GameIcon game={tpl.game} size={44} />
                <Badge tone="accent">{tpl.version}</Badge>
              </div>
              <div className="mt-3">
                <div className="font-semibold">{tpl.name}</div>
                <div className="mono mt-0.5 truncate text-xs text-[var(--color-faint)]">{tpl.image}</div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 text-center">
                <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5 text-xs">
                  <span className="font-semibold">{tpl.memory_mb}</span> <span className="text-[var(--color-faint)]">{t('common.mbRam')}</span>
                </div>
                <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5 text-xs">
                  <span className="font-semibold">{tpl.cpu_percent}%</span> <span className="text-[var(--color-faint)]">CPU</span>
                </div>
                <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5 text-xs">
                  <span className="font-semibold">{tpl.default_port}</span>
                  <span className="text-[var(--color-faint)]"> TCP{tpl.udp_ports?.length ? ` · ${tpl.udp_ports.join(',')} UDP` : ''}</span>
                </div>
                <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5 text-xs">
                  <span className="font-semibold">{Math.round(tpl.disk_mb / 1024)}</span> <span className="text-[var(--color-faint)]">{t('common.gbDisk')}</span>
                </div>
              </div>
              <div className="mt-4 flex-1" />
              {me?.is_admin && (
                <Button variant="primary" className="w-full" onClick={() => setCreateGame(tpl.game)}>
                  <IconPlus width={14} height={14} />{t('common.createServer')}
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}

      {createGame && (
        <CreateServerModal
          initialGame={createGame}
          onClose={() => setCreateGame(null)}
          onCreated={(name) => {
            setCreateGame(null);
            toast.success(t('servers.createdToast', { name }));
          }}
        />
      )}
    </div>
  );
}
