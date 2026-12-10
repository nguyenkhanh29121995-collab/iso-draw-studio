-- v1.36: the admin overview's totals (people, guests, projects, trash, storage, sessions) kept as they
-- change instead of added up over whole tables. Each change appends a small (key, delta) row; nobody
-- updates a shared row, so saves running at the same time never wait on each other. Reading adds the
-- rows up and folds them into one row per key (see PostgresStore.adminStats).
CREATE TABLE IF NOT EXISTS admin_totals (
  key   text   NOT NULL,
  delta bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_totals_key ON admin_totals (key);

CREATE OR REPLACE FUNCTION admin_totals_add(k text, d bigint) RETURNS void LANGUAGE sql AS
$$ INSERT INTO admin_totals (key, delta) SELECT k, d WHERE d IS DISTINCT FROM 0 AND d IS NOT NULL $$;

-- the stored size of a project or version (older rows may not have data_bytes yet)
CREATE OR REPLACE FUNCTION admin_totals_size(b bigint, d jsonb) RETURNS bigint LANGUAGE sql IMMUTABLE AS
$$ SELECT COALESCE(b, octet_length(d::text))::bigint $$;

/* ---------- people: accounts and guests ---------- */
CREATE OR REPLACE FUNCTION admin_totals_users() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE plus_users bigint := 0; plus_guests bigint := 0;
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT plus_users + COUNT(*) FILTER (WHERE email NOT LIKE '%@guest.invalid'), plus_guests + COUNT(*) FILTER (WHERE email LIKE '%@guest.invalid')
      INTO plus_users, plus_guests FROM new_rows;
  END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    SELECT plus_users - COUNT(*) FILTER (WHERE email NOT LIKE '%@guest.invalid'), plus_guests - COUNT(*) FILTER (WHERE email LIKE '%@guest.invalid')
      INTO plus_users, plus_guests FROM old_rows;
  END IF;
  PERFORM admin_totals_add('users', plus_users); PERFORM admin_totals_add('guests', plus_guests);
  RETURN NULL;
END $$;

/* ---------- projects: live, trashed, bytes ---------- */
CREATE OR REPLACE FUNCTION admin_totals_projects() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE live bigint := 0; trash bigint := 0; bytes bigint := 0;
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT live + COUNT(*) FILTER (WHERE deleted_at IS NULL), trash + COUNT(*) FILTER (WHERE deleted_at IS NOT NULL), bytes + COALESCE(SUM(admin_totals_size(data_bytes, data)), 0)
      INTO live, trash, bytes FROM new_rows;
  END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    SELECT live - COUNT(*) FILTER (WHERE deleted_at IS NULL), trash - COUNT(*) FILTER (WHERE deleted_at IS NOT NULL), bytes - COALESCE(SUM(admin_totals_size(data_bytes, data)), 0)
      INTO live, trash, bytes FROM old_rows;
  END IF;
  PERFORM admin_totals_add('projects', live); PERFORM admin_totals_add('trashed', trash); PERFORM admin_totals_add('project_bytes', bytes);
  RETURN NULL;
END $$;

/* ---------- versions: bytes ---------- */
CREATE OR REPLACE FUNCTION admin_totals_versions() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bytes bigint := 0;
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN SELECT bytes + COALESCE(SUM(admin_totals_size(data_bytes, data)), 0) INTO bytes FROM new_rows; END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN SELECT bytes - COALESCE(SUM(admin_totals_size(data_bytes, data)), 0) INTO bytes FROM old_rows; END IF;
  PERFORM admin_totals_add('version_bytes', bytes);
  RETURN NULL;
END $$;

/* ---------- files: bytes ---------- */
CREATE OR REPLACE FUNCTION admin_totals_blobs() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bytes bigint := 0;
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN SELECT bytes + COALESCE(SUM(size), 0) INTO bytes FROM new_rows; END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN SELECT bytes - COALESCE(SUM(size), 0) INTO bytes FROM old_rows; END IF;
  PERFORM admin_totals_add('blob_bytes', bytes);
  RETURN NULL;
END $$;

/* ---------- sessions: count (their updates — last seen — change nothing here) ---------- */
CREATE OR REPLACE FUNCTION admin_totals_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n bigint := 0;
BEGIN
  IF TG_OP = 'INSERT' THEN SELECT COUNT(*) INTO n FROM new_rows; ELSE SELECT -COUNT(*) INTO n FROM old_rows; END IF;
  PERFORM admin_totals_add('sessions', n);
  RETURN NULL;
END $$;

-- statement-level triggers with transition tables: one call per statement however many rows it touches
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES ('users', 'admin_totals_users', true), ('projects', 'admin_totals_projects', true),
      ('project_versions', 'admin_totals_versions', true), ('blobs', 'admin_totals_blobs', true), ('sessions', 'admin_totals_sessions', false)) AS x(tbl, fn, upd) LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t.tbl || '_totals_ins', t.tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t.tbl || '_totals_del', t.tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t.tbl || '_totals_upd', t.tbl);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON %I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION %I()', t.tbl || '_totals_ins', t.tbl, t.fn);
    EXECUTE format('CREATE TRIGGER %I AFTER DELETE ON %I REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION %I()', t.tbl || '_totals_del', t.tbl, t.fn);
    IF t.upd THEN
      EXECUTE format('CREATE TRIGGER %I AFTER UPDATE ON %I REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION %I()', t.tbl || '_totals_upd', t.tbl, t.fn);
    END IF;
  END LOOP;
END $$;

-- start from today's totals (the triggers above are already in place, inside this same transaction)
DELETE FROM admin_totals;
INSERT INTO admin_totals (key, delta)
SELECT * FROM (VALUES
  ('users',         (SELECT COUNT(*) FROM users WHERE email NOT LIKE '%@guest.invalid')),
  ('guests',        (SELECT COUNT(*) FROM users WHERE email LIKE '%@guest.invalid')),
  ('projects',      (SELECT COUNT(*) FROM projects WHERE deleted_at IS NULL)),
  ('trashed',       (SELECT COUNT(*) FROM projects WHERE deleted_at IS NOT NULL)),
  ('project_bytes', (SELECT COALESCE(SUM(admin_totals_size(data_bytes, data)), 0) FROM projects)),
  ('version_bytes', (SELECT COALESCE(SUM(admin_totals_size(data_bytes, data)), 0) FROM project_versions)),
  ('blob_bytes',    (SELECT COALESCE(SUM(size), 0) FROM blobs)),
  ('sessions',      (SELECT COUNT(*) FROM sessions))
) AS v(key, delta);
