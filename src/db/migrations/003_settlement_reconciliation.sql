ALTER TABLE assets ADD COLUMN IF NOT EXISTS soroban_contract_id text;

ALTER TABLE allocations ADD COLUMN IF NOT EXISTS soroban_allocation_id integer;

CREATE UNIQUE INDEX IF NOT EXISTS allocations_treasury_soroban_id_idx
  ON allocations(treasury_id, soroban_allocation_id)
  WHERE soroban_allocation_id IS NOT NULL;

ALTER TABLE settlements ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS reservation_transaction_hash text;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS approval_transaction_hash text;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS explorer_url text;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS failure_retryable boolean NOT NULL DEFAULT false;

UPDATE settlements
SET idempotency_key = 'legacy:' || id::text
WHERE idempotency_key IS NULL;

ALTER TABLE settlements ALTER COLUMN idempotency_key SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS settlements_idempotency_key_idx
  ON settlements(idempotency_key);

CREATE TABLE IF NOT EXISTS reconciliation_cursors (
  contract_id text PRIMARY KEY,
  next_ledger bigint NOT NULL DEFAULT 1,
  event_cursor text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (next_ledger > 0)
);
