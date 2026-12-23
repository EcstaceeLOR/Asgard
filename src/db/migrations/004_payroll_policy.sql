-- Payroll Reserve is fully spendable in the seeded operating model.
-- A reserve floor equal to the allocation limit makes every positive payment
-- limit invalid in the Soroban contract, so keep the persisted policy aligned
-- with the contract's validation rules.
UPDATE allocations
SET protected_reserve_floor = 0,
    updated_at = now()
WHERE allocation_key = 'payroll';

UPDATE policy_configs p
SET max_single_payment_amount = a.limit_amount,
    updated_at = now()
FROM allocations a
WHERE p.allocation_id = a.id
  AND a.allocation_key = 'payroll'
  AND p.version = 1;
