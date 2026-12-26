import test from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair } from "@stellar/stellar-sdk";
import type { Server as RpcServer } from "@stellar/stellar-sdk/rpc";
import { StellarExecutionError } from "../src/stellar/types.js";
import { createContractSource } from "../src/stellar/contracts.js";
import { TestnetWorkspaceBuilder } from "../src/stellar/workspace-builder.js";
import { SorobanContractAdapter, requestIdBytes, settlementReferenceBytes } from "../src/stellar/soroban.js";

test("request and settlement references are stable 32-byte identifiers", () => {
  const request = requestIdBytes("payment-123");
  assert.equal(request.length, 32);
  assert.deepEqual(request, requestIdBytes("payment-123"));
  assert.notDeepEqual(request, settlementReferenceBytes("payment-123"));
});

test("live Soroban execution stays disabled until a signer secret is configured", () => {
  const contractId = "CAMWGQVJHKFETDF77JL4MP3L2H7MPDCPF6OLK2JAVHTT4NA4Y2T277TP";
  assert.equal(createContractSource("https://soroban-testnet.stellar.org", undefined, "testnet")(contractId), null);
  const contracts = createContractSource("https://soroban-testnet.stellar.org", Keypair.random().secret(), "testnet");
  assert.equal(contracts(null), null);
  assert.equal(contracts(contractId), contracts(contractId), "one adapter per contract");
});

test("each organization gets its own contract address, and always the same one", () => {
  const builder = new TestnetWorkspaceBuilder(() => null, Keypair.random().publicKey(), "", null);
  assert.match(builder.contractIdFor("one"), /^C[A-Z2-7]{55}$/);
  assert.equal(builder.contractIdFor("one"), builder.contractIdFor("one"));
  assert.notEqual(builder.contractIdFor("one"), builder.contractIdFor("two"));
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
