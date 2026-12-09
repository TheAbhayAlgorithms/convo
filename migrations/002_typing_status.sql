-- Migration 002: Ephemeral typing indicator state with automatic expiry
CREATE TABLE IF NOT EXISTS typing_status (
  conversation_key TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (conversation_key, user_id)
);

CREATE INDEX IF NOT EXISTS idx_typing_status_conv ON typing_status(conversation_key, expires_at);
