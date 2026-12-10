-- v1.36: personal "diagram" tokens — an AI assistant connected through MCP (see mcp/README.md) draws
-- into the projects of the person who made the token, and nothing else. Same table as the admin's
-- API tokens; only the allowed scopes grow.
ALTER TABLE api_tokens DROP CONSTRAINT IF EXISTS api_tokens_scope_check;
ALTER TABLE api_tokens ADD CONSTRAINT api_tokens_scope_check CHECK (scope IN ('read', 'admin', 'scim', 'diagram'));
CREATE INDEX IF NOT EXISTS api_tokens_created_by ON api_tokens (created_by);
