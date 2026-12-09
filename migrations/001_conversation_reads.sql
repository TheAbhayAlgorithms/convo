-- Migration 001: Persist per-user last-read message position per conversation
CREATE TABLE IF NOT EXISTS conversation_reads (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  conversation_key TEXT NOT NULL,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, conversation_key)
);

CREATE INDEX IF NOT EXISTS idx_conversation_reads_user ON conversation_reads(user_id);
