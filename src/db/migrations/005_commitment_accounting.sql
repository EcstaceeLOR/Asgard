-- Allocation balances are derived from reservations, never written by hand.
-- Every path that changes a reservation (API, settlement, reconciliation) therefore
-- keeps reserved/spent correct, and the CHECK constraints on allocations reject any
-- commitment that would exceed the budget or its protected reserve.

ALTER TABLE reservations ADD COLUMN IF NOT EXISTS transaction_hash text;

CREATE OR REPLACE FUNCTION sync_allocation_commitments() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE allocations SET
      reserved_amount = reserved_amount - CASE WHEN OLD.status = 'reserved' THEN OLD.amount ELSE 0 END,
      spent_amount = spent_amount - CASE WHEN OLD.status = 'consumed' THEN OLD.amount ELSE 0 END
    WHERE id = OLD.allocation_id AND OLD.status IN ('reserved', 'consumed');
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE allocations SET
      reserved_amount = reserved_amount + CASE WHEN NEW.status = 'reserved' THEN NEW.amount ELSE 0 END,
      spent_amount = spent_amount + CASE WHEN NEW.status = 'consumed' THEN NEW.amount ELSE 0 END
    WHERE id = NEW.allocation_id AND NEW.status IN ('reserved', 'consumed');
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Replace any hand-entered balances with the totals the reservation records support.
UPDATE allocations a SET
  reserved_amount = COALESCE((SELECT SUM(r.amount) FROM reservations r WHERE r.allocation_id = a.id AND r.status = 'reserved'), 0),
  spent_amount = COALESCE((SELECT SUM(r.amount) FROM reservations r WHERE r.allocation_id = a.id AND r.status = 'consumed'), 0);

DROP TRIGGER IF EXISTS reservations_sync_allocation ON reservations;
CREATE TRIGGER reservations_sync_allocation
  AFTER INSERT OR UPDATE OF status, amount, allocation_id OR DELETE ON reservations
  FOR EACH ROW EXECUTE FUNCTION sync_allocation_commitments();
