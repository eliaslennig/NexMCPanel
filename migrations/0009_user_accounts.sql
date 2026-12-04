-- User accounts without mandatory email + per-server access grants.
-- Email becomes optional (NULL allowed; Postgres UNIQUE permits many NULLs).

ALTER TABLE users ALTER COLUMN email DROP NOT NULL;

-- Per-server access roles for non-owner users.
-- viewer: read server info, stats, console output, files read
-- member: full control (lifecycle, console commands, files write, backups)
CREATE TABLE IF NOT EXISTS server_members (
    server_id  UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role       TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('viewer','member')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (server_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_server_members_user ON server_members(user_id);
