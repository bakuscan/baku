-- Plan payments in $BAKU (an ERC-20 on one EVM chain, set by env).
-- A payment starts as a price quote; it is confirmed by an on-chain transfer
-- from the user's wallet to the treasury, verified by the server. A share of
-- every payment (burn_bps) is owed to the burn address; admins burn it from
-- the treasury and each burn transaction is verified and recorded in token_burns.
-- Both tables are read and written by trusted server code (asSystem) with
-- explicit user_id checks, like api_keys.

CREATE TABLE token_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan             text NOT NULL CHECK (plan IN ('pro')),
  period_days      integer NOT NULL CHECK (period_days > 0),
  usd_amount       numeric(12, 2) NOT NULL CHECK (usd_amount > 0),
  -- Raw token units (integer, scaled by the token's decimals).
  token_amount     numeric(78, 0) NOT NULL CHECK (token_amount > 0),
  token_decimals   integer NOT NULL,
  price_usd        text NOT NULL,
  chain_id         text NOT NULL,
  token_address    text NOT NULL,
  treasury_address text NOT NULL,
  burn_bps         integer NOT NULL CHECK (burn_bps BETWEEN 0 AND 10000),
  status           text NOT NULL DEFAULT 'quoted' CHECK (status IN ('quoted', 'confirmed')),
  quote_expires_at timestamptz NOT NULL,
  tx_hash          text UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  confirmed_at     timestamptz
);
CREATE INDEX token_payments_user_idx ON token_payments(user_id, created_at DESC);

CREATE TABLE token_burns (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tx_hash       text NOT NULL UNIQUE,
  chain_id      text NOT NULL,
  token_address text NOT NULL,
  token_amount  numeric(78, 0) NOT NULL CHECK (token_amount > 0),
  recorded_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
