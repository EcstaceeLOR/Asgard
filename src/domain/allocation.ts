import { allocationAvailableAmount } from "./state.js";
import type { Allocation, AllocationSelection, PolicyEvaluation } from "./types.js";

export interface AllocationCandidate {
  allocation: Allocation;
  evaluation: PolicyEvaluation;
}

function normalize(value: string): string {
  return ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

function headroom(candidate: AllocationCandidate): bigint {
  return allocationAvailableAmount(candidate.allocation);
}

function failures(candidate: AllocationCandidate): number {
  return candidate.evaluation.checks.filter((check) => check.status !== "pass").length;
}

function byKey(left: AllocationCandidate, right: AllocationCandidate): number {
  return left.allocation.key < right.allocation.key ? -1 : left.allocation.key > right.allocation.key ? 1 : 0;
}

/**
 * Chooses the budget that should fund a payment. Pure and deterministic.
 *
 * A budget named in the purpose is binding: if "Project Alpha" cannot cover the
 * payment, the request is refused rather than quietly moved to another project.
 * Otherwise the eligible budget with the most uncommitted money is used.
 */
export function selectAllocation(
  purpose: string,
  candidates: readonly AllocationCandidate[],
): { candidate: AllocationCandidate; selection: AllocationSelection } | null {
  if (candidates.length === 0) return null;

  const text = normalize(purpose);
  const named = candidates.filter((item) => text.includes(normalize(item.allocation.name)));
  const considered = named.length > 0 ? named : [...candidates];
  const eligible = considered
    .filter((item) => item.evaluation.outcome === "pass")
    .sort((left, right) => {
      const difference = headroom(right) - headroom(left);
      return difference > 0n ? 1 : difference < 0n ? -1 : byKey(left, right);
    });
  const closest = [...considered].sort((left, right) => failures(left) - failures(right) || byKey(left, right));
  const candidate = eligible[0] ?? closest[0];
  if (!candidate) return null;

  const name = candidate.allocation.name;
  const reason = eligible.length === 0
    ? named.length > 0
      ? `${name} is named in the request but cannot fund it. Other budgets were not used in its place.`
      : `No budget can fund this payment. ${name} came closest.`
    : named.length > 0
      ? `${name} is named in the request and passes every check.`
      : eligible.length === 1
        ? `${name} is the only budget that passes every check.`
        : `${name} passes every check and has the most uncommitted money of ${eligible.length} eligible budgets.`;

  return {
    candidate,
    selection: {
      automatic: true,
      reason,
      considered: [...candidates].sort(byKey).map((item) => ({
        allocationId: item.allocation.id,
        name: item.allocation.name,
        eligible: item.evaluation.outcome === "pass",
        reasons: item.evaluation.checks.filter((check) => check.status !== "pass").map((check) => check.message),
      })),
    },
  };
}
