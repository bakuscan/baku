-- $BAKU rewards for subscribers. Every user on an active paid plan can
-- claim a fixed amount (BAKU_CLAIM_AMOUNT) once per calendar month (UTC).
-- A claim is recorded as 'pending' against the wallet the user signed in
-- with; admins send it from the treasury and the payout transaction is
-- verified on-chain before claims are marked 'paid'. One transaction may pay
-- several claims (batch airdrops). Read and written by trusted server code
-- (asSystem) with explicit user_id checks, like token_payments.

CREATE TABLE token_claims (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Calendar month the claim belongs to, 'YYYY-MM' (UTC).
  period         text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  plan           text NOT NULL CHECK (plan IN ('pro', 'enterprise')),
  wallet_address text NOT NULL CHECK (wallet_address ~ '^0x[0-9a-f]{40}$'),
  -- Raw token units (integer, scaled by the token's decimals).
  token_amount   numeric(78, 0) NOT NULL CHECK (token_amount > 0),
  token_decimals integer NOT NULL,
  chain_id       text NOT NULL,
  token_address  text NOT NULL,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  payout_tx_hash text,
  paid_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  paid_at        timestamptz,
  UNIQUE (user_id, period)
);
CREATE INDEX token_claims_status_idx ON token_claims(status, created_at);
CREATE INDEX token_claims_payout_idx ON token_claims(payout_tx_hash);
