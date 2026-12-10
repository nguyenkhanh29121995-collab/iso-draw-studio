-- v1.15 — storage that grows with the CHANGE, not with the document.
-- Images live once per content in `blobs` (key = SHA-256 of the data URL); documents keep the key.
CREATE TABLE IF NOT EXISTS blobs (
  key         TEXT PRIMARY KEY,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  data        TEXT NOT NULL,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS blobs_created_by ON blobs(created_by);
-- Live rooms append their small Yjs updates here between full saves ("compactions" rewrite
-- projects.ydoc + projects.data and delete the rows they cover).
CREATE TABLE IF NOT EXISTS project_updates (
  seq         BIGSERIAL PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  data        BYTEA NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_updates_project ON project_updates(project_id, seq);
