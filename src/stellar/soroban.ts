import { createHash } from "node:crypto";
import {
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import { Api, BasicSleepStrategy, Server as RpcServer } from "@stellar/stellar-sdk/rpc";
import type { StellarNetwork } from "../domain/types.js";
import {
  StellarExecutionError,
  type SorobanReservationInput,
  type SorobanSettlementAdapter,
  type StellarTransactionEvidence,
} from "./types.js";

const networkPassphrase = (network: StellarNetwork): string => (
  network === "testnet" ? Networks.TESTNET : Networks.PUBLIC
);

const explorerBase = (network: StellarNetwork): string => (
  network === "testnet"
    ? "https://stellar.expert/explorer/testnet/tx"
    : "https://stellar.expert/explorer/public/tx"
);

export function requestIdBytes(requestId: string): Uint8Array {
  return createHash("sha256").update(requestId).digest();
}

export function settlementReferenceBytes(paymentRequestId: string): Uint8Array {
  return createHash("sha256").update(`settlement:${paymentRequestId}`).digest();
}

export class SorobanContractAdapter implements SorobanSettlementAdapter {
  private readonly contract: Contract;
  private readonly signer: Keypair;
  private readonly networkPassphrase: string;
  private readonly explorerBaseUrl: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly rpc: RpcServer,
    contractId: string,
    signerSecret: string,
    network: StellarNetwork,
  ) {
    this.contract = new Contract(contractId);
    this.signer = Keypair.fromSecret(signerSecret);
    this.networkPassphrase = networkPassphrase(network);
    this.explorerBaseUrl = explorerBase(network);
  }

  signerPublicKey(): string {
    return this.signer.publicKey();
  }

  reserve(input: SorobanReservationInput): Promise<StellarTransactionEvidence> {
    return this.invoke("reserve", [
      nativeToScVal(input.requester, { type: "address" }),
      nativeToScVal(input.requestId, { type: "bytes" }),
      nativeToScVal(input.allocationId, { type: "u32" }),
      nativeToScVal(input.recipient, { type: "address" }),
      nativeToScVal(input.amount, { type: "i128" }),
      nativeToScVal(input.category, { type: "symbol" }),
      nativeToScVal(input.expiresAt, { type: "u64" }),
    ]);
  }

  approve(requestId: Uint8Array): Promise<StellarTransactionEvidence> {
    return this.invoke("approve", [
      nativeToScVal(this.signer.publicKey(), { type: "address" }),
      nativeToScVal(requestId, { type: "bytes" }),
    ]);
  }

  settle(requestId: Uint8Array, settlementRef: Uint8Array): Promise<StellarTransactionEvidence> {
    return this.invoke("settle", [
      nativeToScVal(this.signer.publicKey(), { type: "address" }),
      nativeToScVal(requestId, { type: "bytes" }),
      nativeToScVal(settlementRef, { type: "bytes" }),
    ]);
  }

  cancel(requestId: Uint8Array): Promise<StellarTransactionEvidence> {
    return this.invoke("cancel", [
      nativeToScVal(this.signer.publicKey(), { type: "address" }),
      nativeToScVal(requestId, { type: "bytes" }),
    ]);
  }

  expire(requestId: Uint8Array): Promise<StellarTransactionEvidence> {
    return this.invoke("expire", [
      nativeToScVal(requestId, { type: "bytes" }),
    ]);
  }

  fail(requestId: Uint8Array, reason: string): Promise<StellarTransactionEvidence> {
    return this.invoke("fail", [
      nativeToScVal(this.signer.publicKey(), { type: "address" }),
      nativeToScVal(requestId, { type: "bytes" }),
      nativeToScVal(reason, { type: "symbol" }),
    ]);
  }

  /** One signer means one sequence number, so transactions are sent strictly in turn. */
  private invoke(method: string, args: ReturnType<typeof nativeToScVal>[]): Promise<StellarTransactionEvidence> {
    const run = this.queue.then(() => this.submit(method, args));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async submit(method: string, args: ReturnType<typeof nativeToScVal>[]): Promise<StellarTransactionEvidence> {
    try {
      const account = await this.rpc.getAccount(this.signer.publicKey());
      const raw = new TransactionBuilder(account, {
        fee: "1000000",
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(this.contract.call(method, ...args))
        .setTimeout(60)
        .build();
      const prepared = await this.rpc.prepareTransaction(raw);
      prepared.sign(this.signer);
      const transactionHash = Buffer.from(prepared.hash()).toString("hex");
      const submitted = await this.rpc.sendTransaction(prepared);
      if (submitted.status === "ERROR") {
        throw new StellarExecutionError(
          `Soroban ${method} submission failed`,
          "SOROBAN_SUBMISSION_FAILED",
          false,
          submitted.hash || transactionHash,
        );
      }
      const result = await this.rpc.pollTransaction(transactionHash, {
        attempts: 30,
        sleepStrategy: (iteration) => Math.min(2_000, BasicSleepStrategy(iteration)),
      });
      if (result.status !== Api.GetTransactionStatus.SUCCESS) {
        throw new StellarExecutionError(
          `Soroban ${method} transaction finished with status ${result.status}`,
          result.status === Api.GetTransactionStatus.NOT_FOUND ? "SOROBAN_NOT_FOUND" : "SOROBAN_TRANSACTION_FAILED",
          result.status === Api.GetTransactionStatus.NOT_FOUND,
          transactionHash,
        );
      }
      return {
        transactionHash,
        ledger: result.ledger,
        explorerUrl: `${this.explorerBaseUrl}/${transactionHash}`,
        events: result.events ? [result.events] : [],
      };
    } catch (error) {
      if (error instanceof StellarExecutionError) throw error;
      throw new StellarExecutionError(
        `Soroban ${method} execution could not be completed: ${error instanceof Error ? error.message : String(error)}`,
        "SOROBAN_NETWORK_ERROR",
        true,
      );
    }
  }
}

export function createSorobanAdapter(
  rpcUrl: string,
  contractId: string,
  signerSecret: string | undefined,
  network: StellarNetwork,
): SorobanContractAdapter | null {
  if (!signerSecret) return null;
  return new SorobanContractAdapter(new RpcServer(rpcUrl), contractId, signerSecret, network);
}
