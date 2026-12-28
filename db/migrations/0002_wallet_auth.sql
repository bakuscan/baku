-- Wallet sign-in (EIP-4361) replaces email/password accounts.
-- Addresses are stored lowercase; email and password columns stay for
-- existing rows but are no longer required.

ALTER TABLE users ADD COLUMN wallet_address text UNIQUE CHECK (wallet_address ~ '^0x[0-9a-f]{40}$');
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
