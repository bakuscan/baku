-- WebAudit AI initial schema.
--
-- Row Level Security model: the application connects as the schema owner and,
-- for every user-scoped request, runs inside a transaction that does
--   SET LOCAL ROLE webaudit_app;
--   set_config('app.user_id', <uuid>, true); set_config('app.user_role', <role>, true);
-- RLS policies below are evaluated for webaudit_app. Trusted server code
-- (workers, auth bootstrap, share links) runs as the owner and bypasses RLS,
-- and always applies explicit ownership checks in queries as well.
-- Secrets are never stored in ordinary columns: passwords are scrypt hashes
-- and session tokens are stored as SHA-256 digests.

-- ---------------------------------------------------------------- helpers

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'webaudit_app') THEN
    CREATE ROLE webaudit_app NOLOGIN;
  END IF;
END $$;

GRANT webaudit_app TO CURRENT_USER;

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('app.user_id', true), '')::uuid
  $$;

CREATE OR REPLACE FUNCTION app_is_admin() RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT coalesce(current_setting('app.user_role', true), '') = 'admin'
  $$;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    NEW.updated_at = now();
    RETURN NEW;
  END $$;

-- ---------------------------------------------------------------- identity

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 320),
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  disabled_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE profiles (
  user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name       text CHECK (length(display_name) <= 80),
  notification_prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expires_idx ON sessions(expires_at);

CREATE TABLE subscriptions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  plan               text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'enterprise')),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled')),
  provider           text,
  provider_ref       text,
  current_period_end timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- reference data

CREATE TABLE blockchain_networks (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  family        text NOT NULL CHECK (family IN ('evm', 'solana', 'sui', 'aptos', 'ton')),
  evm_chain_id  integer,
  native_symbol text NOT NULL,
  explorer_url  text NOT NULL
);

CREATE TABLE projects (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  primary_domain text UNIQUE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- investigations

CREATE TABLE investigations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id        uuid REFERENCES projects(id) ON DELETE SET NULL,
  target_input      text NOT NULL CHECK (length(target_input) <= 1024),
  target_kind       text NOT NULL,
  target_normalized text NOT NULL,
  target            jsonb NOT NULL,
  status            text NOT NULL DEFAULT 'queued'
                    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
  progress          integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  current_stage     text,
  cancel_requested  boolean NOT NULL DEFAULT false,
  error             text,
  overall_score     numeric(5, 1),
  score_label       text,
  verdict           text,
  coverage          numeric(4, 3),
  confidence        numeric(4, 3),
  result            jsonb,
  started_at        timestamptz,
  completed_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX investigations_user_created_idx ON investigations(user_id, created_at DESC);
CREATE INDEX investigations_status_idx ON investigations(status);
CREATE INDEX investigations_target_idx ON investigations(target_normalized);

CREATE TABLE investigation_jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type             text NOT NULL CHECK (type IN ('investigation', 'monitor')),
  investigation_id uuid REFERENCES investigations(id) ON DELETE CASCADE,
  watchlist_id     uuid,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  status           text NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
  attempts         integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 2,
  run_after        timestamptz NOT NULL DEFAULT now(),
  locked_at        timestamptz,
  locked_by        text,
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX investigation_jobs_claim_idx ON investigation_jobs(status, run_after);
CREATE INDEX investigation_jobs_investigation_idx ON investigation_jobs(investigation_id);

CREATE TABLE investigation_steps (
  id               bigserial PRIMARY KEY,
  investigation_id uuid NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  seq              integer NOT NULL,
  module           text NOT NULL,
  stage            text NOT NULL,
  status           text NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'skipped')),
  message          text,
  detail           jsonb,
  started_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz,
  UNIQUE (investigation_id, seq)
);

CREATE TABLE discovered_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  url              text NOT NULL,
  kind             text NOT NULL,
  source           text NOT NULL,
  source_url       text,
  confidence       numeric(3, 2) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (investigation_id, url)
);

CREATE TABLE discovered_accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  platform         text NOT NULL,
  handle           text NOT NULL,
  url              text,
  relationship     text NOT NULL,
  confidence       numeric(3, 2) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (investigation_id, platform, handle)
);

-- ---------------------------------------------------------------- on-chain

CREATE TABLE tokens (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  network_id       text NOT NULL REFERENCES blockchain_networks(id),
  address          text NOT NULL,
  name             text,
  symbol           text,
  decimals         integer,
  total_supply     numeric,
  created_on_chain timestamptz,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (network_id, address)
);

CREATE TABLE token_metrics (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id         uuid NOT NULL REFERENCES tokens(id) ON DELETE CASCADE,
  investigation_id uuid REFERENCES investigations(id) ON DELETE SET NULL,
  price_usd        numeric,
  market_cap_usd   numeric,
  fdv_usd          numeric,
  liquidity_usd    numeric,
  volume_24h_usd   numeric,
  buys_24h         integer,
  sells_24h        integer,
  holder_count     integer,
  source           text NOT NULL,
  captured_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX token_metrics_token_idx ON token_metrics(token_id, captured_at DESC);

CREATE TABLE holder_snapshots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id         uuid NOT NULL REFERENCES tokens(id) ON DELETE CASCADE,
  investigation_id uuid REFERENCES investigations(id) ON DELETE SET NULL,
  holder_count     integer,
  top10_pct        numeric,
  top20_pct        numeric,
  top50_pct        numeric,
  holders          jsonb NOT NULL DEFAULT '[]'::jsonb,
  source           text NOT NULL,
  method_notes     text,
  captured_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX holder_snapshots_token_idx ON holder_snapshots(token_id, captured_at DESC);

CREATE TABLE wallet_profiles (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  network_id         text NOT NULL REFERENCES blockchain_networks(id),
  address            text NOT NULL,
  role               text NOT NULL DEFAULT 'unknown',
  label              text,
  funded_by          text,
  deployed_contracts jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes              text,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (network_id, address)
);

-- ---------------------------------------------------------------- off-chain

CREATE TABLE repositories (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform          text NOT NULL DEFAULT 'github',
  owner             text NOT NULL,
  name              text NOT NULL,
  url               text NOT NULL,
  stars             integer,
  forks             integer,
  watchers          integer,
  open_issues       integer,
  license           text,
  archived          boolean,
  created_at_remote timestamptz,
  pushed_at_remote  timestamptz,
  metrics           jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, owner, name)
);

CREATE TABLE social_metrics (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id   uuid REFERENCES investigations(id) ON DELETE SET NULL,
  platform           text NOT NULL,
  handle             text NOT NULL,
  followers          integer,
  following          integer,
  posts_count        integer,
  account_created_at timestamptz,
  verified           boolean,
  metrics            jsonb NOT NULL DEFAULT '{}'::jsonb,
  captured_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_metrics_handle_idx ON social_metrics(platform, handle, captured_at DESC);

-- ---------------------------------------------------------------- results

CREATE TABLE evidence (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  module           text NOT NULL,
  kind             text NOT NULL,
  title            text NOT NULL,
  source_name      text NOT NULL,
  source_url       text,
  excerpt          text,
  data             jsonb,
  captured_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evidence_investigation_idx ON evidence(investigation_id);

CREATE TABLE findings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  module           text NOT NULL,
  category         text NOT NULL,
  title            text NOT NULL,
  severity         text NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'info', 'positive')),
  status           text NOT NULL CHECK (status IN ('verified', 'heuristic', 'unverified')),
  confidence       numeric(3, 2) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  explanation      text NOT NULL,
  recommendation   text,
  evidence_ids     uuid[] NOT NULL DEFAULT '{}',
  scam_indicator   boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX findings_investigation_idx ON findings(investigation_id, severity);

CREATE TABLE scores (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid NOT NULL UNIQUE REFERENCES investigations(id) ON DELETE CASCADE,
  version          text NOT NULL,
  overall          numeric(5, 1),
  label            text,
  coverage         numeric(4, 3) NOT NULL,
  confidence       numeric(4, 3) NOT NULL,
  verdict          text NOT NULL,
  breakdown        jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid NOT NULL UNIQUE REFERENCES investigations(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  share_token      text UNIQUE,
  summary          text,
  version          integer NOT NULL DEFAULT 1,
  generated_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- monitoring

CREATE TABLE watchlists (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  investigation_id  uuid REFERENCES investigations(id) ON DELETE SET NULL,
  name              text NOT NULL,
  target_normalized text NOT NULL,
  target            jsonb NOT NULL,
  monitors          jsonb NOT NULL DEFAULT '{}'::jsonb,
  interval_hours    integer NOT NULL DEFAULT 24 CHECK (interval_hours BETWEEN 1 AND 168),
  last_checked_at   timestamptz,
  last_snapshot     jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, target_normalized)
);

ALTER TABLE investigation_jobs
  ADD CONSTRAINT investigation_jobs_watchlist_fk FOREIGN KEY (watchlist_id) REFERENCES watchlists(id) ON DELETE CASCADE;

CREATE TABLE alerts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  watchlist_id uuid REFERENCES watchlists(id) ON DELETE CASCADE,
  type         text NOT NULL,
  severity     text NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'info', 'positive')),
  title        text NOT NULL,
  body         text NOT NULL,
  data         jsonb,
  read_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alerts_user_idx ON alerts(user_id, created_at DESC);

-- ---------------------------------------------------------------- operations

CREATE TABLE api_integrations (
  id              text PRIMARY KEY,
  status          text NOT NULL,
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  latency_ms      integer,
  last_error      text,
  details         jsonb
);

CREATE TABLE system_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id          bigserial PRIMARY KEY,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL,
  entity_type text,
  entity_id   text,
  ip          text,
  data        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs(created_at DESC);

CREATE TABLE error_logs (
  id         bigserial PRIMARY KEY,
  source     text NOT NULL,
  message    text NOT NULL,
  context    jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX error_logs_created_idx ON error_logs(created_at DESC);

-- ---------------------------------------------------------------- triggers

CREATE TRIGGER users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER profiles_updated BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER subscriptions_updated BEFORE UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER projects_updated BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER investigations_updated BEFORE UPDATE ON investigations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER investigation_jobs_updated BEFORE UPDATE ON investigation_jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- privileges & RLS

GRANT USAGE ON SCHEMA public TO webaudit_app;
GRANT SELECT ON blockchain_networks, projects, tokens, token_metrics, holder_snapshots,
  wallet_profiles, repositories, social_metrics, api_integrations TO webaudit_app;
GRANT SELECT, UPDATE ON users TO webaudit_app;
GRANT SELECT, INSERT, UPDATE ON profiles, subscriptions TO webaudit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON investigations, watchlists, alerts, reports TO webaudit_app;
GRANT SELECT ON investigation_steps, investigation_jobs, discovered_links, discovered_accounts,
  evidence, findings, scores TO webaudit_app;
GRANT INSERT ON investigation_jobs, audit_logs TO webaudit_app;
GRANT SELECT ON audit_logs, error_logs, system_settings TO webaudit_app;
GRANT INSERT, UPDATE ON system_settings TO webaudit_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO webaudit_app;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_self ON users USING (id = app_current_user_id() OR app_is_admin());

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY profiles_owner ON profiles USING (user_id = app_current_user_id() OR app_is_admin())
  WITH CHECK (user_id = app_current_user_id() OR app_is_admin());

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY subscriptions_read ON subscriptions FOR SELECT USING (user_id = app_current_user_id() OR app_is_admin());
CREATE POLICY subscriptions_admin ON subscriptions FOR UPDATE USING (app_is_admin());
CREATE POLICY subscriptions_admin_insert ON subscriptions FOR INSERT WITH CHECK (app_is_admin());

ALTER TABLE investigations ENABLE ROW LEVEL SECURITY;
CREATE POLICY investigations_owner ON investigations
  USING (user_id = app_current_user_id() OR app_is_admin())
  WITH CHECK (user_id = app_current_user_id());

ALTER TABLE investigation_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY jobs_owner_read ON investigation_jobs FOR SELECT USING (
  app_is_admin() OR EXISTS (SELECT 1 FROM investigations i WHERE i.id = investigation_id AND i.user_id = app_current_user_id()));
CREATE POLICY jobs_owner_insert ON investigation_jobs FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM investigations i WHERE i.id = investigation_id AND i.user_id = app_current_user_id()));

-- Child tables of an investigation share one ownership rule.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['investigation_steps', 'discovered_links', 'discovered_accounts', 'evidence', 'findings', 'scores'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT USING (app_is_admin() OR EXISTS (SELECT 1 FROM investigations i WHERE i.id = investigation_id AND i.user_id = app_current_user_id()))',
      t || '_owner', t);
  END LOOP;
END $$;

ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY reports_owner ON reports USING (user_id = app_current_user_id() OR app_is_admin())
  WITH CHECK (user_id = app_current_user_id());

ALTER TABLE watchlists ENABLE ROW LEVEL SECURITY;
CREATE POLICY watchlists_owner ON watchlists USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());

ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
CREATE POLICY alerts_owner ON alerts USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_admin_read ON audit_logs FOR SELECT USING (app_is_admin());
CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (user_id = app_current_user_id());

ALTER TABLE error_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY error_logs_admin ON error_logs FOR SELECT USING (app_is_admin());

ALTER TABLE system_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_settings_read ON system_settings FOR SELECT USING (true);
CREATE POLICY system_settings_admin ON system_settings FOR INSERT WITH CHECK (app_is_admin());
CREATE POLICY system_settings_admin_update ON system_settings FOR UPDATE USING (app_is_admin());
