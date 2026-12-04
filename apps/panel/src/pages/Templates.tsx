import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import {
  Badge, Button, Card, Empty, ErrorBox, Loading, PageHeader,
} from '../components/ui';
import { IconPlus } from '../components/icons';
import { GameIcon } from '../components/GameIcon';

interface Template {
  id: string; game: string; name: string; version: string; image: string;
  startup: string; default_port: number; udp_ports: number[];
  memory_mb: number; cpu_percent: number; disk_mb: number;
}

// Display order: vanilla/hybrids first, proxies last.
export const TEMPLATE_ORDER = ['minecraft_java', 'paper', 'purpur', 'folia', 'fabric', 'forge', 'neoforge', 'spigot', 'quilt', 'minecraft_bedrock', 'velocity', 'waterfall', 'travertine', 'bungeecord'];

export function sortTemplates<T extends { game: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const ia = TEMPLATE_ORDER.indexOf(a.game);
    const ib = TEMPLATE_ORDER.indexOf(b.game);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });
}

export default function Templates() {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ data: Template[] }>('/api/v1/templates')
      .then((r) => setTemplates(sortTemplates(r.data)))
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="fade-in"><ErrorBox message={error} /></div>;
  if (!templates) return <Loading />;

  return (
    <div className="fade-in">
      <PageHeader
        title="Server types"
        subtitle="Every Minecraft flavor — pick one and choose a version like 1.21.4 or latest"
      />
      {templates.length === 0 ? (
        <Card><Empty title="No templates" hint="Templates are seeded by the administrator" /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {templates.map((t) => (
            <Card key={t.id} className="card-hover flex flex-col p-5">
              <div className="flex items-start justify-between">
                <GameIcon game={t.game} size={44} />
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
