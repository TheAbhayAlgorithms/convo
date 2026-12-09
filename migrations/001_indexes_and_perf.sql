-- Migration 001: Performance indexes for messages, memberships, read receipts, and users.
-- Safe and idempotent; does not modify or delete any existing data.

CREATE INDEX IF NOT EXISTS idx_messages_group_id_desc
  ON messages (LOWER(group_id), id DESC)
  WHERE group_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messages_group_created
  ON messages (LOWER(group_id), created_at DESC, id DESC)
  WHERE group_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messages_dm_sender_recipient
  ON messages (LOWER(sender_id), LOWER(recipient_id), id DESC)
  WHERE group_id IS NULL AND channel_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_messages_dm_recipient_sender
  ON messages (LOWER(recipient_id), LOWER(sender_id), id DESC)
  WHERE group_id IS NULL AND channel_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_group_members_user_status
  ON group_members (LOWER(user_id), status, LOWER(group_id));

CREATE INDEX IF NOT EXISTS idx_conversation_reads_conv
  ON conversation_reads (LOWER(conversation_key), LOWER(user_id));

CREATE INDEX IF NOT EXISTS idx_conversation_reads_user_lower
  ON conversation_reads (LOWER(user_id));

CREATE INDEX IF NOT EXISTS idx_users_active_name
  ON users (is_active, display_name);
