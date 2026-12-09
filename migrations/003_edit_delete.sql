-- Migration 003: Add edited_at and deleted_at columns for message editing and soft deletion.
-- Safe and idempotent; does not modify or delete any existing data.

ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at TEXT;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at TEXT;
