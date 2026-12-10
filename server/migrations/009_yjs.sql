-- v1.13: live co-editing with Yjs. The binary Yjs state of a project lives next to its JSON `data`
-- (which stays the readable copy for REST, exports, versions and backups). NULL = not built yet;
-- the server builds it from `data` the first time someone opens the project live.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS ydoc BYTEA;
