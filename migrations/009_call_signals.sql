CREATE TABLE IF NOT EXISTS call_signals (
  id SERIAL PRIMARY KEY,
  target_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_call_signals_target ON call_signals(LOWER(target_user_id), id);
