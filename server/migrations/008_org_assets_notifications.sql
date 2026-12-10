-- v1.12: organisation templates & shape libraries (assigned to user groups) and in-app notifications.

-- Templates (one page) and shape libraries (items) an admin publishes for everyone or for some
-- user groups. group_ids = [] means every signed-in account.
CREATE TABLE IF NOT EXISTS org_assets (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('template', 'library')),
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  data        JSONB NOT NULL,
  group_ids   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- @mentions in comments (and later other events) for the bell in the top bar.
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC);
