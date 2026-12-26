-- A new contract numbers its budgets from the start again, so an archived budget from an
-- earlier contract must not stop a new budget with the same number from being saved.
DROP INDEX IF EXISTS allocations_treasury_soroban_id_idx;
CREATE UNIQUE INDEX allocations_treasury_soroban_id_idx
  ON allocations(treasury_id, soroban_allocation_id)
  WHERE soroban_allocation_id IS NOT NULL AND status <> 'archived';

-- One transaction can publish several events. Each has its own event_id, which stays unique.
ALTER TABLE soroban_events DROP CONSTRAINT IF EXISTS soroban_events_transaction_hash_event_type_ledger_key;
