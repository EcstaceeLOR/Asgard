import test from "node:test";
import assert from "node:assert/strict";
import { selectAllocation, type AllocationCandidate } from "../src/domain/allocation.js";

function candidate(key: string, name: string, limit: bigint, pass: boolean): AllocationCandidate {
  return {
    allocation: {
      id: key, treasuryId: "t", key, name, description: null, sorobanAllocationId: null,
      limitAmount: limit, protectedReserveFloor: 0n, reservedAmount: 0n, spentAmount: 0n, status: "active",
    },
    evaluation: {
      outcome: pass ? "pass" : "fail", policyVersion: 1, allocationId: key, requiresApproval: true,
      checks: [{ key: "available_funds", status: pass ? "pass" : "fail", passed: pass, message: pass ? "ok" : "not enough", observed: {} }],
    },
  };
}

test("a budget named in the purpose is used even when another has more money", () => {
  const result = selectAllocation("Developer for project alpha", [
    candidate("beta", "Project Beta", 9_000n, true),
    candidate("alpha", "Project Alpha", 3_000n, true),
  ]);
  assert.equal(result?.candidate.allocation.key, "alpha");
});

test("a named budget that cannot pay is refused, never swapped for another", () => {
  const result = selectAllocation("Contractor on Project Alpha", [
    candidate("alpha", "Project Alpha", 3_000n, false),
    candidate("beta", "Project Beta", 9_000n, true),
  ]);
  assert.equal(result?.candidate.allocation.key, "alpha");
  assert.equal(result?.candidate.evaluation.outcome, "fail");
  assert.match(result?.selection.reason ?? "", /not used in its place/);
});

test("without a named budget, the eligible budget with most headroom wins regardless of input order", () => {
  const items = [
    candidate("alpha", "Project Alpha", 3_000n, true),
    candidate("beta", "Project Beta", 9_000n, true),
    candidate("payroll", "Payroll Reserve", 90_000n, false),
  ];
  assert.equal(selectAllocation("Website design", items)?.candidate.allocation.key, "beta");
  assert.equal(selectAllocation("Website design", [...items].reverse())?.candidate.allocation.key, "beta");
});

test("every budget considered is reported with its reasons", () => {
  const result = selectAllocation("Website design", [candidate("alpha", "Project Alpha", 1n, false)]);
  assert.deepEqual(result?.selection.considered[0]?.reasons, ["not enough"]);
  assert.equal(selectAllocation("Website design", []), null);
});
