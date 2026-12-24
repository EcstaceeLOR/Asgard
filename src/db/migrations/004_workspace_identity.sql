ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_address text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_name text;

DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_wallet_address_format
    CHECK (wallet_address IS NULL OR wallet_address ~ '^G[A-Z2-7]{55}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS users_wallet_address_idx
  ON users(wallet_address)
  WHERE wallet_address IS NOT NULL;
