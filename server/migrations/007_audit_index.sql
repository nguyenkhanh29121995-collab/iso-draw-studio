-- Retention sweeps delete audit entries by age.
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at);
