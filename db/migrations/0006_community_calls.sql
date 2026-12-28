-- Calls to the X bot: one row per public post that mentions it, with the scan
-- it started and the reply it got. Read and written only by trusted server
-- code (asSystem), so no grant to webaudit_app is needed.

CREATE TABLE community_calls (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id          text NOT NULL UNIQUE CHECK (post_id ~ '^[0-9]{1,25}$'),
  conversation_id  text,
  author_id        text NOT NULL,
  author_handle    text NOT NULL CHECK (author_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  author_name      text NOT NULL,
  post_text        text NOT NULL,
  posted_at        timestamptz NOT NULL,
  target_input     text,
  target           text,
  investigation_id uuid REFERENCES investigations(id) ON DELETE SET NULL,
  -- queued: waiting for a scan slot; scanning: scan running; replying: post being sent;
  -- skipped: nothing to scan, or over a limit (never answered).
  status           text NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued', 'scanning', 'replying', 'replied', 'skipped', 'failed')),
  attempts         integer NOT NULL DEFAULT 0,
  reply_post_id    text,
  error            text,
  hidden_at        timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_calls_status_idx ON community_calls(status, created_at);
CREATE INDEX community_calls_feed_idx ON community_calls(posted_at DESC);
CREATE INDEX community_calls_author_idx ON community_calls(author_id, created_at);

-- The bot account's OAuth 2.0 session (one row). X refresh tokens work once,
-- so the newest pair lives here; both are stored encrypted.
CREATE TABLE x_bot_auth (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- SHA-256 of the X_BOT_REFRESH_TOKEN this session grew from; a new login replaces the session.
  seed_hash     text NOT NULL,
  refresh_token text NOT NULL,
  access_token  text,
  expires_at    timestamptz,
  account_id    text,
  username      text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
