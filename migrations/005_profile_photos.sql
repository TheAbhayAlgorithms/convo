-- Migration 005: Add profile photo columns to users table.
-- Safe and idempotent; does not modify or delete any existing data.

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_data TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_mime TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_updated_at TEXT;
