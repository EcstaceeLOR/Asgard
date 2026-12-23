import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePaymentPolicy } from "../src/domain/policy.js";
import type { Allocation, PolicyConfig } from "../src/domain/types.js";

const allocation: Allocation = {
  id: "allocation-alpha",
  treasuryId: "treasury-1",
  key: "alpha",
  name: "Project Alpha",
  description: null,
  sorobanAllocationId: 1,
  limitAmount: 20_000n,
  protectedReserveFloor: 2_000n,
  reservedAmount: 3_500n,
  spentAmount: 4_000n,
  status: "active",
};

const policy: PolicyConfig = {
  version: 4,
  maxSinglePaymentAmount: 5_000n,
  requiresApproval: true,
  enforceReserveFloor: true,
};

function validInput(overrides: Partial<Parameters<typeof evaluatePaymentPolicy>[0]> = {}) {
  return {
    treasuryId: "treasury-1",
    treasuryAssetId: "asset-usdc",
    requestedAssetId: "asset-usdc",
    allocation,
    allocationMatchesTreasury: true,
    policy,
    recipient: { id: "recipient-1", treasuryId: "treasury-1", approved: true },
    recipientMatchesTreasury: true,
    recipientAllowed: true,
    categoryExists: true,
    categoryAllowed: true,
    categoryKey: "development",
    amount: 1_000n,
    ...overrides,
  };
}

test("policy evaluation is deterministic and passes eligible payments", () => {
  const first = evaluatePaymentPolicy(validInput());
  const second = evaluatePaymentPolicy(validInput());
  assert.deepEqual(first, second);
  assert.equal(first.outcome, "pass");
  assert.equal(first.policyVersion, 4);
  assert.equal(first.checks.every((check) => check.status === "pass"), true);
});

test("policy evaluation explains reserve-floor and payment-limit failures", () => {
  const result = evaluatePaymentPolicy(validInput({ amount: 5_001n }));
  assert.equal(result.outcome, "fail");
  assert.equal(result.checks.find((check) => check.key === "payment_limit")?.status, "fail");
  assert.match(result.checks.find((check) => check.key === "payment_limit")?.message ?? "", /per-payment limit/);

  const reserveResult = evaluatePaymentPolicy(validInput({ amount: 12_501n }));
  assert.equal(reserveResult.outcome, "fail");
  assert.equal(reserveResult.checks.find((check) => check.key === "available_funds")?.status, "fail");
  assert.equal(
    reserveResult.checks.find((check) => check.key === "available_funds")?.observed.availableAmount,
    "10_500".replaceAll("_", ""),
  );
});

test("policy evaluation returns missing when required configuration is absent", () => {
  const result = evaluatePaymentPolicy(validInput({
    allocation: null,
    allocationMatchesTreasury: null,
    policy: null,
    recipient: null,
    recipientMatchesTreasury: null,
    recipientAllowed: null,
    categoryExists: null,
    categoryAllowed: null,
  }));
  assert.equal(result.outcome, "missing");
  assert.equal(result.policyVersion, null);
  assert.equal(result.checks.some((check) => check.status === "missing"), true);
});

test("policy evaluation rejects payroll category on an allocation that does not allow it", () => {
  const result = evaluatePaymentPolicy(validInput({
    categoryKey: "payroll",
    categoryAllowed: false,
  }));
  assert.equal(result.outcome, "fail");
  const categoryCheck = result.checks.find((check) => check.key === "category_allocation_match");
  assert.equal(categoryCheck?.status, "fail");
  assert.equal(categoryCheck?.observed.categoryKey, "payroll");
});

test("policy evaluation fails when the selected allocation or asset does not match the treasury", () => {
  const result = evaluatePaymentPolicy(validInput({
    allocationMatchesTreasury: false,
    requestedAssetId: "asset-xlm",
  }));
  assert.equal(result.outcome, "fail");
  assert.equal(result.checks.find((check) => check.key === "allocation_match")?.status, "fail");
  assert.equal(result.checks.find((check) => check.key === "asset_match")?.status, "fail");
});
