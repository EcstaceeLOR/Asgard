import test from "node:test";
import assert from "node:assert/strict";
import { shareUsed } from "../web/lib/share.js";

test("the share of a budget used shows small amounts and never rounds up to full", () => {
  const labels = [[0n, 12_000n], [1n, 20_000n], [23n, 20_000n], [17n, 15_000n], [2_500n, 20_000n], [19_999n, 20_000n], [20_000n, 20_000n]]
    .map(([used, limit]) => shareUsed(used ?? 0n, limit ?? 0n).label);
  assert.deepEqual(labels, ["0%", "under 0.1%", "0.1%", "0.1%", "12.5%", "99.9%", "100%"]);
  assert.equal(shareUsed(0n, 12_000n).width, "0");
  assert.equal(shareUsed(5n, 0n).label, "0%");
});
