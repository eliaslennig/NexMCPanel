-- Per-user UI language preference (BCP-47-ish code, e.g. 'en', 'de', 'zh-CN').
ALTER TABLE users ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en';
