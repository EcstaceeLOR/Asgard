import test from "node:test";
import assert from "node:assert/strict";
import { canPerformMutation, isApprovalDecision } from "../src/domain/roles.js";

test("role permissions are explicit for each payment mutation", () => {
  assert.equal(canPerformMutation("requester", "create_payment_request"), true);
  assert.equal(canPerformMutation("requester", "approve_payment_request"), false);
  assert.equal(canPerformMutation("approver", "create_payment_request"), false);
  assert.equal(canPerformMutation("approver", "approve_payment_request"), true);
  assert.equal(canPerformMutation("approver", "reject_payment_request"), true);
  assert.equal(canPerformMutation("admin", "create_payment_request"), true);
  assert.equal(canPerformMutation("admin", "approve_payment_request"), true);
});

test("approval decisions accept only the two persisted decisions", () => {
  assert.equal(isApprovalDecision("approved"), true);
  assert.equal(isApprovalDecision("rejected"), true);
  assert.equal(isApprovalDecision("pending"), false);
  assert.equal(isApprovalDecision(undefined), false);
});
