import test from "node:test";
import assert from "node:assert/strict";
import { createSorobanAdapter, requestIdBytes, settlementReferenceBytes } from "../src/stellar/soroban.js";

test("request and settlement references are stable 32-byte identifiers", () => {
  const request = requestIdBytes("payment-123");
  assert.equal(request.length, 32);
  assert.deepEqual(request, requestIdBytes("payment-123"));
  assert.notDeepEqual(request, settlementReferenceBytes("payment-123"));
});

test("live Soroban execution stays disabled until a signer secret is configured", () => {
  assert.equal(
    createSorobanAdapter(
      "https://soroban-testnet.stellar.org",
      `C${"A".repeat(55)}`,
      undefined,
      "testnet",
    ),
    null,
  );
});
