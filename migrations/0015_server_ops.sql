-- Server ops: scheduled restarts, lifecycle webhooks, plugin tracking.

ALTER TABLE servers ADD COLUMN IF NOT EXISTS auto_restart BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS auto_restart_interval_min INTEGER NOT NULL DEFAULT 1440;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS auto_restart_warn_min INTEGER NOT NULL DEFAULT 5;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS last_auto_restart_at TIMESTAMPTZ;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS webhook_url TEXT NOT NULL DEFAULT '';
ALTER TABLE servers ADD COLUMN IF NOT EXISTS plugins_auto_update BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS last_plugin_check_at TIMESTAMPTZ;

-- Tracks which Modrinth project each installed jar came from so updates can
-- be checked/applied automatically. Rows are written on panel installs;
-- jars dropped in manually are simply not tracked.
CREATE TABLE IF NOT EXISTS server_plugins (
    server_id     UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    filename      TEXT NOT NULL,
    dir           TEXT NOT NULL DEFAULT 'plugins',
    project_id    TEXT NOT NULL DEFAULT '',
    version_id    TEXT NOT NULL DEFAULT '',
    version_number TEXT NOT NULL DEFAULT '',
    installed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (server_id, filename)
);
CREATE INDEX IF NOT EXISTS idx_server_plugins_server ON server_plugins(server_id);
