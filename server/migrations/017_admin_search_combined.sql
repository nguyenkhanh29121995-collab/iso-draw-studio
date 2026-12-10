-- v1.36: one trigram index per search box instead of one per column. The admin searches match
-- "name OR email" (people), "who OR what" (audit log); PostgreSQL cannot combine two LIKE indexes
-- under an OR with a LIMIT, so it kept scanning whole tables (35 ms on 50 000 people, 69 ms on
-- 200 000 audit rows). The queries now match one expression — the two fields joined by chr(1),
-- a character nobody types — and these indexes serve it (0.2 ms and 0.35 ms on the same data).
-- Skipped, like 016, where pg_trgm is not available.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE INDEX IF NOT EXISTS users_search_trgm ON users USING gin ((LOWER(name) || chr(1) || LOWER(email::text)) gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS audit_search_trgm ON audit_log USING gin ((LOWER(COALESCE(actor_email, '')) || chr(1) || LOWER(COALESCE(target, ''))) gin_trgm_ops);
    -- the per-column people indexes from 016 are replaced by the one above
    DROP INDEX IF EXISTS users_name_trgm;
    DROP INDEX IF EXISTS users_email_trgm;
  END IF;
END $$;
