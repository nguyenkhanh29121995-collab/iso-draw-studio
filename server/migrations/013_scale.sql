-- v1.23 — scale: stored diagram sizes, monthly audit-log partitions.

-- 1. The size of each diagram is kept with its row. Before, every storage figure (quota checks, the
--    Users list sorted by storage, Overview) turned every diagram into text again.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS data_bytes BIGINT;
ALTER TABLE project_versions ADD COLUMN IF NOT EXISTS data_bytes BIGINT;
CREATE OR REPLACE FUNCTION isodraw_data_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.data_bytes := octet_length(NEW.data::text);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS projects_data_bytes ON projects;
CREATE TRIGGER projects_data_bytes BEFORE INSERT OR UPDATE OF data ON projects FOR EACH ROW EXECUTE FUNCTION isodraw_data_bytes();
DROP TRIGGER IF EXISTS versions_data_bytes ON project_versions;
CREATE TRIGGER versions_data_bytes BEFORE INSERT ON project_versions FOR EACH ROW EXECUTE FUNCTION isodraw_data_bytes();
-- rows written before this version get their size from the server, in small batches after start-up
-- (no long lock here); these indexes find them and stay empty afterwards
CREATE INDEX IF NOT EXISTS projects_size_todo ON projects (id) WHERE data_bytes IS NULL;
CREATE INDEX IF NOT EXISTS versions_size_todo ON project_versions (id) WHERE data_bytes IS NULL;

-- 2. The audit log in monthly partitions (UTC months): retention drops whole old months instead of
--    deleting row by row, and date filters only read the months they need. Ids keep counting.
ALTER TABLE audit_log RENAME TO audit_log_v1;
ALTER SEQUENCE audit_log_id_seq OWNED BY NONE;
CREATE TABLE audit_log (
  id          BIGINT NOT NULL DEFAULT nextval('audit_log_id_seq'),
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id    TEXT,
  actor_email TEXT,
  action      TEXT NOT NULL,
  target      TEXT,
  detail      JSONB,
  ip          TEXT,
  PRIMARY KEY (id, at)
) PARTITION BY RANGE (at);
-- anything outside the months below (a wrong clock, a month nobody created yet) lands here
CREATE TABLE audit_log_default PARTITION OF audit_log DEFAULT;
DO $$
DECLARE m DATE; last DATE;
BEGIN
  SELECT date_trunc('month', COALESCE(MIN(at), now()) AT TIME ZONE 'UTC')::date INTO m FROM audit_log_v1;
  last := (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '2 months')::date;
  WHILE m <= last LOOP
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF audit_log FOR VALUES FROM (%L) TO (%L)',
      'audit_log_' || to_char(m, 'YYYYMM'), to_char(m, 'YYYY-MM-DD') || ' 00:00:00+00', to_char((m + interval '1 month')::date, 'YYYY-MM-DD') || ' 00:00:00+00');
    m := (m + interval '1 month')::date;
  END LOOP;
END $$;
INSERT INTO audit_log (id, at, actor_id, actor_email, action, target, detail, ip)
  SELECT id, at, actor_id, actor_email, action, target, detail, ip FROM audit_log_v1;
DROP TABLE audit_log_v1;
ALTER SEQUENCE audit_log_id_seq OWNED BY audit_log.id;
CREATE INDEX IF NOT EXISTS audit_at_idx ON audit_log (at DESC);
CREATE INDEX IF NOT EXISTS audit_action_at_idx ON audit_log (action, at);
