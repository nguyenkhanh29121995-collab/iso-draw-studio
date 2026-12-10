-- v1.24 — team projects and finer sharing.

-- 1. A project can belong to a group ("team project"): every member of the group gets `group_role`,
--    the group's managers manage it like its owner, and it stays with the group when the person who
--    made it leaves. owner_id stays the person who made it (whose quota it counts against).
ALTER TABLE projects ADD COLUMN IF NOT EXISTS group_id TEXT REFERENCES user_groups(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS group_role TEXT NOT NULL DEFAULT 'edit';
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_group_role_check;
ALTER TABLE projects ADD CONSTRAINT projects_group_role_check CHECK (group_role IN ('view', 'edit'));
CREATE INDEX IF NOT EXISTS projects_group_idx ON projects (group_id, updated_at DESC) WHERE group_id IS NOT NULL;

-- 2. People added to a project can also be its managers (add / remove people, links, page locks).
ALTER TABLE project_members DROP CONSTRAINT IF EXISTS project_members_role_check;
ALTER TABLE project_members ADD CONSTRAINT project_members_role_check CHECK (role IN ('view', 'edit', 'manage'));
ALTER TABLE project_members ADD COLUMN IF NOT EXISTS added_by TEXT REFERENCES users(id) ON DELETE SET NULL;

-- 3. A whole group added to a project: whoever is in the group has access, who leaves it loses it.
CREATE TABLE IF NOT EXISTS project_groups (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  group_id   TEXT NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('view', 'edit', 'manage')),
  added_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, group_id)
);
CREATE INDEX IF NOT EXISTS project_groups_group_idx ON project_groups (group_id);

-- 4. Per-page edit locks, kept outside the document so nobody can unlock a page by editing it: only
--    the listed people and groups (and the project's owner and managers) change a locked page; the
--    others with edit access see it read-only. The server checks REST saves and live edits.
CREATE TABLE IF NOT EXISTS project_page_locks (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  page_id    TEXT NOT NULL,
  user_ids   JSONB NOT NULL DEFAULT '[]',
  group_ids  JSONB NOT NULL DEFAULT '[]',
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, page_id)
);
