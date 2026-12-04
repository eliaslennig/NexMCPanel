-- Minimum (reserved) memory per server, in MB. 0 = no reservation.
-- memory_mb remains the hard maximum enforced via docker --memory;
-- memory_min_mb maps to docker --memory-reservation.
ALTER TABLE servers ADD COLUMN IF NOT EXISTS memory_min_mb INTEGER NOT NULL DEFAULT 0;
