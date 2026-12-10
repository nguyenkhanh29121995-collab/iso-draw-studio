ALTER TABLE user_groups ADD COLUMN IF NOT EXISTS locked boolean NOT NULL DEFAULT false;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS room_locked boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS projects_room_locked_idx ON projects(id) WHERE room_locked;
