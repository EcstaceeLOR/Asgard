# Asgard Treasury Soroban Contract

This contract is the on-chain authority for Asgard's allocation limits, protected reserves, recipient and category policy, fund reservations, approvals, and settlement state.

## Lifecycle

```text
reserve → pending
pending → approved → settled
pending → rejected
pending/approved → released, expired, or failed
```

Reservations increase `allocation.reserved` immediately. Settlement moves the amount from `reserved` to `spent`. Release paths return the amount to available allocation capacity.

## Invariant

Every mutation preserves:

```text
reserved + spent <= allocation limit
reserved + spent + protected reserve floor <= allocation limit
```

The second check protects the configured reserve floor from ordinary payments.

## Authorization

- The admin initializes the contract and manages allocations, policies, recipients, categories, approvers, and settlement operators.
- A requester must authorize a reservation and can cancel their own pending or approved reservation.
- An enabled approver can approve or reject pending reservations.
- An enabled settlement operator can settle approved reservations or release them as failed.
- Anyone can call expiry after the reservation deadline so stale commitments can be cleaned up.

## Public operations

- `initialize`
- `create_allocation`
- `configure_allocation`
- `set_backup_amount` (financial manager only)
- `upgrade` (financial manager only)
- `set_payment_limit`
- `set_recipient_approval`
- `set_allocation_recipient`
- `set_allocation_category`
- `set_approver`
- `set_settlement_operator`
- `deposit`
- `reserve`
- `approve`
- `reject`
- `cancel`
- `expire`
- `fail`
- `settle`

The contract emits typed events for role changes, allocation changes, policy changes, reservation lifecycle changes, deposits, and settlements. Those events are the source that the backend reconciliation worker will index in Issue #5.
