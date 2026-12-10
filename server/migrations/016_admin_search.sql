-- v1.34: the admin panel's searches ("name or email contains…", projects, audit) use LIKE '%…%',
-- which a plain b-tree index cannot serve. Trigram indexes make them fast on large directories.
-- pg_trgm ships with PostgreSQL; where the database user may not create extensions this step is
-- skipped and the searches keep working as before.
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm not available (%), admin search indexes skipped', SQLERRM;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE INDEX IF NOT EXISTS users_name_trgm ON users USING gin (LOWER(name) gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS users_email_trgm ON users USING gin (LOWER(email) gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS projects_name_trgm ON projects USING gin (LOWER(name) gin_trgm_ops);
  END IF;
END $$;

-- the overview counts trashed projects and guest accounts on every refresh
CREATE INDEX IF NOT EXISTS projects_trashed_idx ON projects (deleted_at) WHERE deleted_at IS NOT NULL;
