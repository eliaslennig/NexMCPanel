import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Card, Empty, ErrorBox, Loading, PageHeader } from '../components/ui';

interface Template {
  id: string; game: string; name: string; version: string; image: string;
  startup: string; default_port: number; memory_mb: number; cpu_percent: number; disk_mb: number;
}

export default function Templates() {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ data: Template[] }>('/api/v1/templates')
      .then((r) => setTemplates(r.data))
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <ErrorBox message={error} />;
  if (!templates) return <Loading />;

  return (
    <div>
      <PageHeader title="Templates" subtitle="Game installation profiles" />
      {templates.length === 0 ? (
        <Card><Empty title="No templates" hint="Templates are seeded by the administrator" /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {templates.map((t) => (
            <Card key={t.id} className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-medium">{t.name}</div>
                  <div className="text-xs text-[var(--color-muted)]">{t.game} · {t.version}</div>
                </div>
              </div>
              <dl className="mt-3 space-y-1 text-xs">
                <div className="flex justify-between"><dt className="text-[var(--color-muted)]">Image</dt><dd className="font-mono">{t.image}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--color-muted)]">Startup</dt><dd className="font-mono">{t.startup}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--color-muted)]">Port</dt><dd>{t.default_port}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--color-muted)]">Defaults</dt><dd>{t.memory_mb} MB · {t.cpu_percent}% CPU · {t.disk_mb} MB disk</dd></div>
              </dl>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
