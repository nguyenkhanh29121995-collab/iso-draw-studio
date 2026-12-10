-- v1.20 — admin operations: devices of a session, last activity, AI usage, settings history.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_agent TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS users_last_seen_idx ON users(last_seen_at);
CREATE INDEX IF NOT EXISTS shares_created_by_idx ON share_links(created_by);

CREATE TABLE IF NOT EXISTS ai_usage (
  id            BIGSERIAL PRIMARY KEY,
  user_id       TEXT REFERENCES users(id) ON DELETE SET NULL,
  at            TIMESTAMPTZ NOT NULL,
  kind          TEXT NOT NULL,
  model         TEXT NOT NULL DEFAULT '',
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  ok            BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ai_usage_user_at ON ai_usage(user_id, at);
CREATE INDEX IF NOT EXISTS ai_usage_at ON ai_usage(at);

-- every saved version of the admin settings (diff + restore in the Admin panel)
CREATE TABLE IF NOT EXISTS settings_history (
  id        BIGSERIAL PRIMARY KEY,
  at        TIMESTAMPTZ NOT NULL,
  by_id     TEXT,
  by_email  TEXT,
  data      JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS settings_history_at ON settings_history(at);
