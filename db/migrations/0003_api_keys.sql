-- API keys for agents connecting over MCP (/api/mcp).
-- Only the SHA-256 of a key is stored; the key itself is shown once at creation.
-- Like sessions, keys are read and written by trusted server code (asSystem)
-- with explicit user_id checks, so no grant to webaudit_app is needed.

CREATE TABLE api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  key_hash     text NOT NULL UNIQUE,
  key_prefix   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX api_keys_user_idx ON api_keys(user_id);
