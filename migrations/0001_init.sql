-- NEX initial schema. All timestamps are timestamptz stored in UTC.

CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email         TEXT NOT NULL UNIQUE,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL DEFAULT '',
    is_admin      BOOLEAN NOT NULL DEFAULT FALSE,
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','disabled')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at TIMESTAMPTZ
);

CREATE TABLE sessions (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ,
    ip_address   TEXT,
    user_agent   TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expiry ON sessions(expires_at) WHERE revoked_at IS NULL;

CREATE TABLE api_tokens (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    scopes       TEXT[] NOT NULL DEFAULT '{}',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ
);
CREATE INDEX idx_api_tokens_user ON api_tokens(user_id);

CREATE TABLE organizations (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name       TEXT NOT NULL,
    slug       TEXT NOT NULL UNIQUE,
    owner_id   UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
    org_id    UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role      TEXT NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id);

CREATE TABLE nodes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID REFERENCES organizations(id) ON DELETE SET NULL,
    name            TEXT NOT NULL,
    fqdn            TEXT NOT NULL,
    daemon_port     INTEGER NOT NULL DEFAULT 8081,
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','connecting','online','offline','draining','error')),
    token_hash      TEXT NOT NULL,
    agent_version   TEXT,
    os              TEXT,
    arch            TEXT,
    cpu_cores       INTEGER,
    memory_bytes    BIGINT,
    disk_bytes      BIGINT,
    disk_used_bytes BIGINT,
    allocated_cpu   INTEGER NOT NULL DEFAULT 0,
    allocated_mem   BIGINT NOT NULL DEFAULT 0,
    server_count    INTEGER NOT NULL DEFAULT 0,
    last_seen_at    TIMESTAMPTZ,
    enrolled_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (fqdn, daemon_port)
);

CREATE TABLE templates (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    game          TEXT NOT NULL,
    name          TEXT NOT NULL,
    version       TEXT NOT NULL,
    image         TEXT NOT NULL,
    startup       TEXT NOT NULL,
    install_steps JSONB NOT NULL DEFAULT '[]',
    env_defaults  JSONB NOT NULL DEFAULT '{}',
    default_port  INTEGER NOT NULL DEFAULT 25565,
    memory_mb     INTEGER NOT NULL DEFAULT 1024,
    cpu_percent   INTEGER NOT NULL DEFAULT 100,
    disk_mb       INTEGER NOT NULL DEFAULT 5120,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (game, version)
);

CREATE TABLE servers (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    node_id     UUID REFERENCES nodes(id) ON DELETE SET NULL,
    owner_id    UUID NOT NULL REFERENCES users(id),
    template_id UUID REFERENCES templates(id),
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    game        TEXT NOT NULL DEFAULT 'minecraft_java',
    version     TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'installing'
                CHECK (status IN ('installing','starting','running','stopping','stopped','crashed','error')),
    memory_mb   INTEGER NOT NULL,
    cpu_percent INTEGER NOT NULL DEFAULT 100,
    disk_mb     INTEGER NOT NULL DEFAULT 5120,
    ports       INTEGER[] NOT NULL DEFAULT '{}',
    env         JSONB NOT NULL DEFAULT '{}',
    container_id TEXT,
    egg_vars    JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at  TIMESTAMPTZ,
    stopped_at  TIMESTAMPTZ
);
CREATE INDEX idx_servers_org ON servers(org_id);
CREATE INDEX idx_servers_node ON servers(node_id);
CREATE INDEX idx_servers_owner ON servers(owner_id);
CREATE INDEX idx_servers_status ON servers(status);

CREATE TABLE jobs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type         TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued','claimed','running','succeeded','failed','cancelled')),
    payload      JSONB NOT NULL DEFAULT '{}',
    result       JSONB,
    error        TEXT,
    priority     INTEGER NOT NULL DEFAULT 0,
    attempts     INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    run_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_by    TEXT,
    locked_at    TIMESTAMPTZ,
    progress     INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    org_id       UUID REFERENCES organizations(id) ON DELETE CASCADE,
    server_id    UUID REFERENCES servers(id) ON DELETE CASCADE,
    node_id      UUID REFERENCES nodes(id) ON DELETE SET NULL,
    created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at   TIMESTAMPTZ,
    finished_at  TIMESTAMPTZ
);
CREATE INDEX idx_jobs_claimable ON jobs(status, run_at) WHERE status = 'queued';
CREATE INDEX idx_jobs_status ON jobs(status);
CREATE INDEX idx_jobs_server ON jobs(server_id);

CREATE TABLE backups (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id    UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'creating'
                 CHECK (status IN ('creating','ready','failed','restoring','deleted')),
    size_bytes   BIGINT,
    checksum     TEXT,
    storage_ref  TEXT,
    error        TEXT,
    created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    deleted_at   TIMESTAMPTZ
);
CREATE INDEX idx_backups_server ON backups(server_id);
CREATE INDEX idx_backups_org ON backups(org_id);

CREATE TABLE audit_events (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id        UUID REFERENCES organizations(id) ON DELETE SET NULL,
    user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
    action        TEXT NOT NULL,
    resource_type TEXT,
    resource_id   TEXT,
    ip_address    TEXT,
    user_agent    TEXT,
    metadata      JSONB NOT NULL DEFAULT '{}',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_org ON audit_events(org_id, created_at DESC);
CREATE INDEX idx_audit_user ON audit_events(user_id, created_at DESC);
