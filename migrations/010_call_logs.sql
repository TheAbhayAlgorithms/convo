CREATE TABLE IF NOT EXISTS call_logs (
  id SERIAL PRIMARY KEY,
  call_id TEXT NOT NULL UNIQUE,
  caller_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  callee_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('ringing', 'connected', 'missed', 'declined', 'ended')),
  started_at TEXT NOT NULL,
  connected_at TEXT,
  ended_at TEXT,
  duration_seconds INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_call_logs_caller ON call_logs(LOWER(caller_id), id DESC);
CREATE INDEX IF NOT EXISTS idx_call_logs_callee ON call_logs(LOWER(callee_id), id DESC);
