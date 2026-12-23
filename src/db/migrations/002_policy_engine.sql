ALTER TABLE approvals ADD COLUMN IF NOT EXISTS idempotency_key text;

UPDATE approvals
SET idempotency_key = 'legacy:' || id::text
WHERE idempotency_key IS NULL;

ALTER TABLE approvals ALTER COLUMN idempotency_key SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS approvals_idempotency_key_idx
  ON approvals(idempotency_key);

CREATE INDEX IF NOT EXISTS policy_configs_allocation_effective_idx
  ON policy_configs(allocation_id, effective_from DESC, version DESC);

CREATE INDEX IF NOT EXISTS recipients_treasury_approved_idx
  ON recipients(treasury_id, approved);
