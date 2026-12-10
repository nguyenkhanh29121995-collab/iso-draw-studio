-- v1.37: the admin project list is ordered by last change, size or name; without an index in that order every
-- page sorted all projects (≈70 ms at 97,500). Whole-table indexes: the default list shows live and trashed
-- projects together, and the live-only filter just skips the few trashed rows while walking them in order.
CREATE INDEX IF NOT EXISTS projects_updated ON projects (updated_at DESC);
CREATE INDEX IF NOT EXISTS projects_size ON projects ((COALESCE(data_bytes, octet_length(data::text))) DESC);
CREATE INDEX IF NOT EXISTS projects_lower_name ON projects (LOWER(name));
