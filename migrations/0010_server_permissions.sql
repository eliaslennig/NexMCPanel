-- Granular per-server permissions.
-- server_members.permissions holds the explicit capability set enforced by
-- the API. `role` is kept as a preset label (viewer/member/custom) for the UI.
ALTER TABLE server_members ADD COLUMN IF NOT EXISTS permissions text[] NOT NULL DEFAULT '{}';

-- Backfill: viewer -> view only; member -> everything the old member role
-- could do (including server deletion, matching previous behavior).
UPDATE server_members
SET permissions = CASE role
    WHEN 'viewer' THEN ARRAY['view']
    ELSE ARRAY['view','console','power','files','backups','players','settings','delete']
END;

UPDATE server_members SET role='custom' WHERE role NOT IN ('viewer','member','custom');

ALTER TABLE server_members DROP CONSTRAINT IF EXISTS server_members_role_check;
ALTER TABLE server_members ADD CONSTRAINT server_members_role_check
  CHECK (role IN ('viewer','member','custom'));
