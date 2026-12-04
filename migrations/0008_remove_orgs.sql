-- Remove the organizations layer. Every resource is scoped directly to its
-- owning user; nodes gain an owner_id backfilled from their org owner.

ALTER TABLE nodes ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE SET NULL;
UPDATE nodes n SET owner_id = o.owner_id
    FROM organizations o WHERE n.org_id = o.id AND n.owner_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_nodes_owner ON nodes(owner_id);

ALTER TABLE servers   DROP COLUMN org_id;
ALTER TABLE nodes     DROP COLUMN org_id;
ALTER TABLE backups   DROP COLUMN org_id;
ALTER TABLE jobs      DROP COLUMN org_id;
ALTER TABLE audit_events DROP COLUMN org_id;

DROP TABLE IF EXISTS memberships;
DROP TABLE IF EXISTS organizations;
