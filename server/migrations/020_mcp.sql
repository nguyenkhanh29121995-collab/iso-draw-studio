-- v1.38: Claude Desktop (MCP) working on diagrams, watched live.
-- A personal token per connection (each person makes theirs; it acts with that person's rights),
-- one session per Claude Desktop connection, and every tool call it makes, in order (seq).
CREATE TABLE IF NOT EXISTS mcp_tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  prefix       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS mcp_tokens_user ON mcp_tokens (user_id);

CREATE TABLE IF NOT EXISTS mcp_sessions (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id       TEXT REFERENCES mcp_tokens(id) ON DELETE SET NULL,
  client         TEXT NOT NULL,
  started_at     TIMESTAMPTZ NOT NULL,
  last_seen_at   TIMESTAMPTZ NOT NULL,
  ended_at       TIMESTAMPTZ,
  stop_requested BOOLEAN NOT NULL DEFAULT false,
  -- project id → the version saved before the session first changed it (rollback)
  snapshots      JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS mcp_sessions_user ON mcp_sessions (user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS mcp_actions (
  seq         BIGSERIAL PRIMARY KEY,
  id          TEXT NOT NULL UNIQUE,
  session_id  TEXT NOT NULL REFERENCES mcp_sessions(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL,
  project_id  TEXT,
  page_id     TEXT,
  tool        TEXT NOT NULL,
  kind        TEXT NOT NULL,           -- read | write | control
  status      TEXT NOT NULL,           -- running | awaiting | ok | warning | error | cancelled | declined
  input       JSONB,
  output      JSONB,
  error       TEXT,
  targets     JSONB NOT NULL DEFAULT '[]',
  undo        JSONB,                   -- what the change replaced and what it wrote (undo / redo)
  undone      BOOLEAN NOT NULL DEFAULT false,
  retry_of    TEXT,
  started_at  TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS mcp_actions_project ON mcp_actions (project_id, seq);
CREATE INDEX IF NOT EXISTS mcp_actions_session ON mcp_actions (session_id, seq);
CREATE INDEX IF NOT EXISTS mcp_actions_user ON mcp_actions (user_id, seq);
