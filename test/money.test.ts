import test from "node:test";
import assert from "node:assert/strict";
import { formatDecimalAmount, parseDecimalAmount } from "../src/domain/money.js";

test("money parsing is lossless in asset base units", () => {
  assert.equal(parseDecimalAmount("3500.25", 7), 35_002_500_000n);
  assert.equal(formatDecimalAmount(35_002_500_000n, 7), "3500.25");
});

test("money parsing rejects precision loss", () => {
  assert.throws(() => parseDecimalAmount("1.00000001", 7), /more than 7 decimal places/);
});

test("money formatting keeps zero and trims insignificant decimals", () => {
  assert.equal(formatDecimalAmount(0n, 7), "0");
  assert.equal(formatDecimalAmount(12_000_000_000n, 7), "1200");
});
