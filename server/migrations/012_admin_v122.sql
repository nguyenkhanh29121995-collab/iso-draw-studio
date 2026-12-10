-- v1.22 — admin: forced password change, auditor / support roles, API tokens, outgoing webhooks.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
-- the Users list sorts and filters on these
CREATE INDEX IF NOT EXISTS users_created_idx ON users(created_at);
CREATE INDEX IF NOT EXISTS users_lower_name_idx ON users(LOWER(name));
-- failed sign-ins per account / address (Security → sign-in attempts)
CREATE INDEX IF NOT EXISTS audit_action_at_idx ON audit_log(action, at);

-- tokens for scripts, SCIM provisioning and monitoring: only the SHA-256 of the token is stored
CREATE TABLE IF NOT EXISTS api_tokens (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  prefix        TEXT NOT NULL,
  scope         TEXT NOT NULL CHECK (scope IN ('read', 'admin', 'scim')),
  created_by    TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL,
  expires_at    TIMESTAMPTZ,
  last_used_at  TIMESTAMPTZ,
  last_ip       TEXT,
  revoked_at    TIMESTAMPTZ
);

-- outgoing webhooks: audit events posted to other systems, signed with HMAC-SHA256
CREATE TABLE IF NOT EXISTS webhooks (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  url           TEXT NOT NULL,
  secret        TEXT NOT NULL,
  events        JSONB NOT NULL DEFAULT '[]',
  enabled       BOOLEAN NOT NULL DEFAULT true,
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL,
  last_at       TIMESTAMPTZ,
  last_status   INTEGER,
  last_error    TEXT,
  failures      INTEGER NOT NULL DEFAULT 0
);
