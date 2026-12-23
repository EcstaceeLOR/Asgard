CREATE TABLE IF NOT EXISTS wallet_auth_challenges (
  id uuid PRIMARY KEY,
  wallet_address text NOT NULL CHECK (wallet_address ~ '^G[A-Z2-7]{55}$'),
  message text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wallet_auth_challenges_expiry_idx
  ON wallet_auth_challenges (expires_at)
  WHERE consumed_at IS NULL;
