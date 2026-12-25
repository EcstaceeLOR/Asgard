import test from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair } from "@stellar/stellar-sdk";
import type { Server as RpcServer } from "@stellar/stellar-sdk/rpc";
import { StellarExecutionError } from "../src/stellar/types.js";
import { SorobanContractAdapter, createSorobanAdapter, requestIdBytes, settlementReferenceBytes } from "../src/stellar/soroban.js";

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

function adapterWith(rpc: Record<string, unknown>) {
  const signer = Keypair.random();
  const base = {
    getAccount: async () => new Account(signer.publicKey(), "1"),
    prepareTransaction: async (transaction: unknown) => transaction,
  };
  return new SorobanContractAdapter(
    { ...base, ...rpc } as unknown as RpcServer,
    "CAMWGQVJHKFETDF77JL4MP3L2H7MPDCPF6OLK2JAVHTT4NA4Y2T277TP", signer.secret(), "testnet", 0,
  );
}

const pay = (adapter: SorobanContractAdapter) => adapter.agentPay(requestIdBytes("p"), settlementReferenceBytes("p"));

test("a lost reply does not hide a payment that went through", async () => {
  let sends = 0;
  const evidence = await pay(adapterWith({
    // The first copy is applied but the reply is lost, so the second is refused as a repeat.
    sendTransaction: async () => { sends += 1; if (sends === 1) throw new Error("socket hang up"); return { status: "ERROR" }; },
    pollTransaction: async () => ({ status: "SUCCESS", ledger: 7 }),
  }));
  assert.equal(sends, 2);
  assert.equal(evidence.ledger, 7);
});

test("an unknown outcome keeps the transaction hash, and a refusal is final", async () => {
  const offline = async () => { throw new Error("offline"); };
  await assert.rejects(pay(adapterWith({ sendTransaction: offline, pollTransaction: offline })), (error: unknown) => (
    error instanceof StellarExecutionError && error.retryable && /^[0-9a-f]{64}$/.test(error.transactionHash ?? "")
  ));
  await assert.rejects(pay(adapterWith({ sendTransaction: async () => ({ status: "ERROR" }) })), (error: unknown) => (
    error instanceof StellarExecutionError && !error.retryable
  ));
});
