-- Migration 003: Private attachments table served via expiring signed URLs
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  uploader_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  conversation_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL
);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_attachments_conv ON attachments(conversation_key);
