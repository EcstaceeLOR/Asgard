import test from "node:test";
import assert from "node:assert/strict";
import { historyDetails, historyWords } from "../web/lib/history.js";

const written = (payload: unknown) => historyDetails(payload).map(({ label, value, kind }) => `${label}|${value}|${kind}`);

test("contract amounts and times in History are marked as money and times, never shown raw", () => {
  assert.deepEqual(written({ amount: "150000000", mandate_spent: "2150000000", transactionHash: "d".repeat(64) }), ["Amount|150000000|money", "Agent limit spent|2150000000|money"]);
  assert.deepEqual(written({ amount: "20000000000", previous: "5000000000" }), ["Amount|20000000000|money", "Previous|5000000000|money"]);
  assert.deepEqual(written({ expires_at: "1800485999", max_payment: "2000000000", total_limit: "50000000000" }), ["Expires at|2027-01-20T22:59:59.000Z|time", "Max payment|2000000000|money", "Total limit|50000000000|money"]);
  assert.deepEqual(written({ name: "project_sigma", limit: "0", protected_reserve_floor: "200000000" }), ["|Project Sigma|text", "Limit|0|money", "Backup amount|200000000|money"]);
});

test("History leaves out identifiers and says what was allowed or not", () => {
  assert.deepEqual(written({ reason: "Funds moved", newContract: `C${"A".repeat(55)}`, settlement_ref: "1ebb", approvalId: "7", scope: "manager", policy: {} }), ["|Funds moved|text"]);
  assert.deepEqual(written({ allowed: true }), ["|Allowed|text"]);
  assert.deepEqual(written({ enabled: false }), ["|Not allowed|text"]);
  assert.deepEqual(written({ status: "pending_approval", authorizedBy: "agent_mandate", reader: "model" }), ["Status|pending approval|text", "Authorized by|agent limit|text", "Read by|AI|text"]);
  assert.deepEqual(written(null), []);
});

test("History names events with the words used in the rest of the app", () => {
  const names = ["allocation_recipient_updated", "mandate_granted", "reservation_created", "settlement_confirmed", "soroban_event", "transaction", "agent_payment"].map(historyWords);
  assert.deepEqual(names, ["Budget payee updated", "Agent limit granted", "Hold created", "Payment confirmed", "Contract event", "Payment transaction", "Agent payment"]);
});
