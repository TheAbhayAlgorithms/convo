ALTER TABLE group_members ADD COLUMN IF NOT EXISTS removed_at TEXT;
ALTER TABLE group_members DROP CONSTRAINT IF EXISTS group_members_status_check;
ALTER TABLE group_members ADD CONSTRAINT group_members_status_check CHECK (status IN ('pending', 'accepted', 'rejected', 'removed'));
