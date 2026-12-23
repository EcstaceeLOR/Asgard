import { allocationAvailableAmount } from "./state.js";
import type {
  Allocation,
  PolicyConfig,
  PolicyEvaluation,
  PolicyCheckResult,
  Recipient,
  UUID,
} from "./types.js";

export interface PolicyEvaluationInput {
  treasuryId: UUID;
  treasuryAssetId: UUID | null;
  requestedAssetId: UUID | null;
  allocation: Allocation | null;
  allocationMatchesTreasury: boolean | null;
  policy: PolicyConfig | null;
  recipient: Pick<Recipient, "id" | "treasuryId" | "approved"> | null;
  recipientMatchesTreasury: boolean | null;
  recipientAllowed: boolean | null;
  categoryExists: boolean | null;
  categoryAllowed: boolean | null;
  categoryKey: string;
  amount: bigint;
}

function check(
  key: string,
  status: "pass" | "fail" | "missing",
  message: string,
  observed: Record<string, string | number | boolean | null>,
): PolicyCheckResult {
  return { key, status, passed: status === "pass", message, observed };
}

function outcomeOf(checks: PolicyCheckResult[]): "pass" | "fail" | "missing" {
  if (checks.some((item) => item.status === "fail")) return "fail";
  if (checks.some((item) => item.status === "missing")) return "missing";
  return "pass";
}

/**
 * Evaluates a payment against a complete, immutable policy snapshot.
 * The function has no clock, database, network, or AI dependency, which makes
 * a result reproducible for the same ledger and policy inputs.
 */
export function evaluatePaymentPolicy(input: PolicyEvaluationInput): PolicyEvaluation {
  const checks: PolicyCheckResult[] = [];

  if (input.allocationMatchesTreasury === null || input.allocation === null) {
    checks.push(check(
      "allocation_match",
      "missing",
      "An allocation must be selected before policy evaluation can continue",
      { treasuryId: input.treasuryId, allocationId: input.allocation?.id ?? null },
    ));
  } else if (!input.allocationMatchesTreasury) {
    checks.push(check(
      "allocation_match",
      "fail",
      "The selected allocation belongs to a different treasury",
      { treasuryId: input.treasuryId, allocationTreasuryId: input.allocation.treasuryId },
    ));
  } else {
    checks.push(check(
      "allocation_match",
      "pass",
      "The allocation belongs to the requested treasury",
      { treasuryId: input.treasuryId, allocationId: input.allocation.id },
    ));
  }

  if (input.requestedAssetId === null || input.treasuryAssetId === null) {
    checks.push(check(
      "asset_match",
      "missing",
      "A treasury asset and requested asset are required",
      { treasuryAssetId: input.treasuryAssetId, requestedAssetId: input.requestedAssetId },
    ));
  } else if (input.requestedAssetId !== input.treasuryAssetId) {
    checks.push(check(
      "asset_match",
      "fail",
      "The requested asset is not the configured treasury asset",
      { treasuryAssetId: input.treasuryAssetId, requestedAssetId: input.requestedAssetId },
    ));
  } else {
    checks.push(check(
      "asset_match",
      "pass",
      "The requested asset matches the configured treasury asset",
      { treasuryAssetId: input.treasuryAssetId, requestedAssetId: input.requestedAssetId },
    ));
  }

  if (input.allocation === null) {
    checks.push(check("allocation_active", "missing", "Allocation details are required", { status: null }));
  } else if (input.allocation.status !== "active") {
    checks.push(check(
      "allocation_active",
      "fail",
      "Payments can only use active allocations",
      { allocationId: input.allocation.id, status: input.allocation.status },
    ));
  } else {
    checks.push(check(
      "allocation_active",
      "pass",
      "The allocation is active",
      { allocationId: input.allocation.id, status: input.allocation.status },
    ));
  }

  if (input.recipient === null || input.recipientMatchesTreasury === null) {
    checks.push(check(
      "recipient_match",
      "missing",
      "An approved recipient from this treasury is required",
      { recipientId: input.recipient?.id ?? null, recipientTreasuryId: input.recipient?.treasuryId ?? null },
    ));
  } else if (!input.recipientMatchesTreasury) {
    checks.push(check(
      "recipient_match",
      "fail",
      "The recipient belongs to a different treasury",
      { treasuryId: input.treasuryId, recipientTreasuryId: input.recipient.treasuryId },
    ));
  } else if (!input.recipient.approved) {
    checks.push(check(
      "recipient_approved",
      "fail",
      "The recipient is not approved for treasury payments",
      { recipientId: input.recipient.id, approved: input.recipient.approved },
    ));
  } else {
    checks.push(check(
      "recipient_approved",
      "pass",
      "The recipient is approved for treasury payments",
      { recipientId: input.recipient.id, approved: input.recipient.approved },
    ));
  }

  if (input.recipientAllowed === null) {
    checks.push(check(
      "recipient_allocation_match",
      "missing",
      "Recipient allocation eligibility is required",
      { recipientId: input.recipient?.id ?? null, allocationId: input.allocation?.id ?? null },
    ));
  } else if (!input.recipientAllowed) {
    checks.push(check(
      "recipient_allocation_match",
      "fail",
      "The recipient is not allowed by this allocation",
      { recipientId: input.recipient?.id ?? null, allocationId: input.allocation?.id ?? null },
    ));
  } else {
    checks.push(check(
      "recipient_allocation_match",
      "pass",
      "The recipient is allowed by this allocation",
      { recipientId: input.recipient?.id ?? null, allocationId: input.allocation?.id ?? null },
    ));
  }

  if (input.categoryExists === null || input.categoryAllowed === null) {
    checks.push(check(
      "category_allocation_match",
      "missing",
      "A category explicitly allowed by this allocation is required",
      { categoryKey: input.categoryKey, categoryExists: input.categoryExists, allocationId: input.allocation?.id ?? null },
    ));
  } else if (!input.categoryExists) {
    checks.push(check(
      "category_allocation_match",
      "fail",
      "The expense category does not exist in this treasury",
      { categoryKey: input.categoryKey, categoryExists: input.categoryExists },
    ));
  } else if (!input.categoryAllowed) {
    checks.push(check(
      "category_allocation_match",
      "fail",
      "The expense category is not allowed by this allocation",
      { categoryKey: input.categoryKey, categoryAllowed: input.categoryAllowed, allocationId: input.allocation?.id ?? null },
    ));
  } else {
    checks.push(check(
      "category_allocation_match",
      "pass",
      "The expense category is allowed by this allocation",
      { categoryKey: input.categoryKey, categoryAllowed: input.categoryAllowed, allocationId: input.allocation?.id ?? null },
    ));
  }

  if (input.amount <= 0n) {
    checks.push(check(
      "amount_positive",
      "fail",
      "Payment amount must be greater than zero",
      { amount: input.amount.toString() },
    ));
  } else {
    checks.push(check(
      "amount_positive",
      "pass",
      "Payment amount is greater than zero",
      { amount: input.amount.toString() },
    ));
  }

  if (input.policy === null) {
    checks.push(check(
      "payment_limit",
      "missing",
      "No active policy version exists for this allocation",
      { policyVersion: null, amount: input.amount.toString(), maxSinglePaymentAmount: null },
    ));
    checks.push(check(
      "available_funds",
      "missing",
      "Available funds cannot be calculated without an active policy",
      { policyVersion: null, availableAmount: null, requestedAmount: input.amount.toString() },
    ));
  } else {
    if (input.amount > input.policy.maxSinglePaymentAmount) {
      checks.push(check(
        "payment_limit",
        "fail",
        "Payment exceeds the allocation's per-payment limit",
        {
          policyVersion: input.policy.version,
          amount: input.amount.toString(),
          maxSinglePaymentAmount: input.policy.maxSinglePaymentAmount.toString(),
        },
      ));
    } else {
      checks.push(check(
        "payment_limit",
        "pass",
        "Payment is within the allocation's per-payment limit",
        {
          policyVersion: input.policy.version,
          amount: input.amount.toString(),
          maxSinglePaymentAmount: input.policy.maxSinglePaymentAmount.toString(),
        },
      ));
    }

    if (input.allocation === null) {
      checks.push(check(
        "available_funds",
        "missing",
        "Allocation balances are required to calculate available funds",
        { policyVersion: input.policy.version, availableAmount: null, requestedAmount: input.amount.toString() },
      ));
    } else {
      const availableAmount = input.policy.enforceReserveFloor
        ? allocationAvailableAmount(input.allocation)
        : input.allocation.limitAmount - input.allocation.reservedAmount - input.allocation.spentAmount;
      const safeAvailableAmount = availableAmount > 0n ? availableAmount : 0n;
      if (safeAvailableAmount < input.amount) {
        checks.push(check(
          "available_funds",
          "fail",
          "Payment exceeds available allocation funds after commitments and reserve floor",
          {
            policyVersion: input.policy.version,
            availableAmount: safeAvailableAmount.toString(),
            requestedAmount: input.amount.toString(),
            reserveFloorEnforced: input.policy.enforceReserveFloor,
          },
        ));
      } else {
        checks.push(check(
          "available_funds",
          "pass",
          "Allocation has enough available funds after commitments and reserve floor",
          {
            policyVersion: input.policy.version,
            availableAmount: safeAvailableAmount.toString(),
            requestedAmount: input.amount.toString(),
            reserveFloorEnforced: input.policy.enforceReserveFloor,
          },
        ));
      }
    }
  }

  return {
    outcome: outcomeOf(checks),
    policyVersion: input.policy?.version ?? null,
    allocationId: input.allocation?.id ?? null,
    requiresApproval: input.policy?.requiresApproval ?? null,
    checks,
  };
}
