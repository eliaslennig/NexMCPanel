import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import {
  Badge, Button, Card, Empty, ErrorBox, Loading, PageHeader,
} from '../components/ui';
import { IconGamepad, IconPlus } from '../components/icons';
import { gameBadgeClass } from './Servers';

interface Template {
  id: string; game: string; name: string; version: string; image: string;
  startup: string; default_port: number; udp_ports: number[];
  memory_mb: number; cpu_percent: number; disk_mb: number;
}

export default function Templates() {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ data: Template[] }>('/api/v1/templates')
      .then((r) => setTemplates(r.data))
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="fade-in"><ErrorBox message={error} /></div>;
  if (!templates) return <Loading />;

  return (
    <div className="fade-in">
      <PageHeader
        title="Game templates"
        subtitle="Supported games and their installation profiles"
      />
      {templates.length === 0 ? (
        <Card><Empty title="No templates" hint="Templates are seeded by the administrator" /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {templates.map((t) => (
            <Card key={t.id} className="card-hover flex flex-col p-5">
              <div className="flex items-start justify-between">
                <div className={`flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br ${gameBadgeClass(t.game)}`}>
                  <IconGamepad width={20} height={20} />
                </div>
                <Badge tone="accent">{t.version}</Badge>
              </div>
              <div className="mt-3">
                <div className="font-semibold">{t.name}</div>
                <div className="mono mt-0.5 truncate text-xs text-[var(--color-faint)]">{t.image}</div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 text-center">
                <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5 text-xs">
                  <span className="font-semibold">{t.memory_mb}</span> <span className="text-[var(--color-faint)]">MB RAM</span>
                </div>
                <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5 text-xs">
                  <span className="font-semibold">{t.cpu_percent}%</span> <span className="text-[var(--color-faint)]">CPU</span>
                </div>
                <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5 text-xs">
                  <span className="font-semibold">{t.default_port}</span>
                  <span className="text-[var(--color-faint)]"> TCP{t.udp_ports?.length ? ` · ${t.udp_ports.join(',')} UDP` : ''}</span>
                </div>
                <div className="rounded-lg bg-[var(--color-panel2)]/60 py-1.5 text-xs">
                  <span className="font-semibold">{Math.round(t.disk_mb / 1024)}</span> <span className="text-[var(--color-faint)]">GB disk</span>
                </div>
              </div>
              <div className="mt-4 flex-1" />
              <Link to="/servers">
                <Button variant="primary" className="w-full"><IconPlus width={14} height={14} /> Create server</Button>
              </Link>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
