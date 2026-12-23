import test from "node:test";
import assert from "node:assert/strict";
import { allocationAvailableAmount, canTransitionPayment, canTransitionReservation } from "../src/domain/state.js";

test("payment transitions only allow forward lifecycle changes", () => {
  assert.equal(canTransitionPayment("draft", "pending_policy"), true);
  assert.equal(canTransitionPayment("pending_approval", "settled"), false);
  assert.equal(canTransitionPayment("settled", "failed"), false);
});

test("reservation transitions allow release and consumption once", () => {
  assert.equal(canTransitionReservation("reserved", "released"), true);
  assert.equal(canTransitionReservation("released", "reserved"), false);
});

test("available allocation funds account for commitments and protected floor", () => {
  assert.equal(allocationAvailableAmount({
    limitAmount: 20_000n,
    reservedAmount: 3_500n,
    spentAmount: 4_000n,
    protectedReserveFloor: 0n,
  }), 12_500n);
  assert.equal(allocationAvailableAmount({
    limitAmount: 12_000n,
    reservedAmount: 0n,
    spentAmount: 0n,
    protectedReserveFloor: 12_000n,
  }), 0n);
});
