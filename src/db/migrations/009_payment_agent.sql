-- The financial manager signs approvals and agent spending limits with their own wallet.
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS transaction_hash text;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS authorized_by text NOT NULL DEFAULT 'manager'
  CHECK (authorized_by IN ('manager', 'agent_mandate'));

-- Who may use a mandate, and the transaction that granted it. The amounts, expiry and running
-- total live only in the Soroban contract, which is what enforces them.
CREATE TABLE IF NOT EXISTS agent_mandates (
  allocation_id uuid PRIMARY KEY REFERENCES allocations(id),
  scope text NOT NULL CHECK (scope IN ('manager', 'members')),
  granted_by uuid NOT NULL REFERENCES users(id),
  transaction_hash text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now()
);
