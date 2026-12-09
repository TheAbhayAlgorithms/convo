-- Migration 004: Add member roles ('admin' | 'member') and backfill group creators as admin
ALTER TABLE group_members ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';

UPDATE group_members gm
SET role = 'admin'
FROM groups g
WHERE LOWER(gm.group_id) = LOWER(g.id) AND LOWER(gm.user_id) = LOWER(g.created_by);
