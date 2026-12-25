import { createHash } from "node:crypto";
import {
  Account,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
} from "@stellar/stellar-sdk";
import { Api, BasicSleepStrategy, Server as RpcServer } from "@stellar/stellar-sdk/rpc";
import type { StellarNetwork } from "../domain/types.js";
import {
  StellarExecutionError,
  type ManagerCall,
  type OnChainMandate,
  type SorobanReservationInput,
  type SorobanSettlementAdapter,
  type StellarTransactionEvidence,
  type WalletTransaction,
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

const NETWORK_ATTEMPTS = 4;

export class SorobanContractAdapter implements SorobanSettlementAdapter {
  private readonly contract: Contract;
  private readonly signer: Keypair;
  private readonly networkPassphrase: string;
  private readonly explorerBaseUrl: string;
  private queue: Promise<unknown> = Promise.resolve();
  private knownManager: string | null = null;

  constructor(
    private readonly rpc: RpcServer,
    contractId: string,
    signerSecret: string,
    network: StellarNetwork,
    private readonly retryDelayMs = 1_000,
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

  agentPay(requestId: Uint8Array, settlementRef: Uint8Array): Promise<StellarTransactionEvidence> {
    return this.invoke("agent_pay", [
      nativeToScVal(this.signer.publicKey(), { type: "address" }),
      nativeToScVal(requestId, { type: "bytes" }),
      nativeToScVal(settlementRef, { type: "bytes" }),
    ]);
  }

  /** Remembered once found: the server's key cannot change it. */
  async manager(): Promise<string | null> {
    if (this.knownManager === null) {
      const value = await this.read("manager", [], /non-existent contract function|MissingValue/i);
      this.knownManager = typeof value === "string" ? value : null;
    }
    return this.knownManager;
  }

  async reservationStatus(requestId: Uint8Array): Promise<string | null> {
    const value = await this.read("get_reservation", [nativeToScVal(requestId, { type: "bytes" })], /Error\(Contract, #15\)/) as
      { status?: unknown } | null;
    const status = value?.status;
    return Array.isArray(status) ? String(status[0]) : typeof status === "string" ? status : null;
  }

  async mandate(allocationId: number): Promise<OnChainMandate | null> {
    const value = await this.read("get_mandate", [nativeToScVal(allocationId, { type: "u32" })]) as
      { agent: string; max_payment: bigint; total_limit: bigint; spent: bigint; expires_at: bigint } | null | undefined;
    return value
      ? { agent: value.agent, maxPayment: value.max_payment, totalLimit: value.total_limit, spent: value.spent, expiresAt: value.expires_at }
      : null;
  }

  async backupAmount(allocationId: number): Promise<bigint | null> {
    const value = await this.read("get_allocation", [nativeToScVal(allocationId, { type: "u32" })]) as
      { protected_reserve_floor?: unknown } | null;
    return typeof value?.protected_reserve_floor === "bigint" ? value.protected_reserve_floor : null;
  }

  async prepareForWallet(wallet: string, call: ManagerCall): Promise<WalletTransaction> {
    const manager = nativeToScVal(wallet, { type: "address" });
    const args = call.method === "approve"
      ? [manager, nativeToScVal(call.requestId, { type: "bytes" })]
      : call.method === "revoke_mandate"
        ? [manager, nativeToScVal(call.allocationId, { type: "u32" })]
        : call.method === "set_backup_amount"
        ? [manager, nativeToScVal(call.allocationId, { type: "u32" }), nativeToScVal(call.amount, { type: "i128" })]
        : [
          manager,
          nativeToScVal(call.allocationId, { type: "u32" }),
          nativeToScVal(call.agent, { type: "address" }),
          nativeToScVal(call.maxPayment, { type: "i128" }),
          nativeToScVal(call.totalLimit, { type: "i128" }),
          nativeToScVal(call.expiresAt, { type: "u64" }),
        ];
    try {
      const account = await this.walletAccount(wallet);
      const raw = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: this.networkPassphrase })
        .addOperation(this.contract.call(call.method, ...args))
        .setTimeout(300)
        .build();
      const prepared = await this.rpc.prepareTransaction(raw);
      return {
        transactionXdr: prepared.toXDR(),
        transactionHash: Buffer.from(prepared.hash()).toString("hex"),
        networkPassphrase: this.networkPassphrase,
      };
    } catch (error) {
      if (error instanceof StellarExecutionError) throw error;
      throw new StellarExecutionError(
        `Soroban ${call.method} could not be prepared: ${error instanceof Error ? error.message : String(error)}`,
        "SOROBAN_NETWORK_ERROR",
        true,
      );
    }
  }

  async submitSigned(signedXdr: string, expectedHash: string): Promise<StellarTransactionEvidence> {
    let transaction: ReturnType<typeof TransactionBuilder.fromXDR>;
    try {
      transaction = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase);
    } catch {
      throw new StellarExecutionError("The wallet returned an unreadable transaction", "INVALID_SIGNED_TRANSACTION", false);
    }
    if (Buffer.from(transaction.hash()).toString("hex") !== expectedHash || transaction.signatures.length === 0) {
      throw new StellarExecutionError("The wallet did not sign the transaction Asgard prepared", "INVALID_SIGNED_TRANSACTION", false);
    }
    return this.send("wallet approval", transaction, expectedHash);
  }

  /** On Testnet a wallet that has never been funded is given free test XLM for the network fee. */
  private async walletAccount(wallet: string) {
    try {
      return await this.rpc.getAccount(wallet);
    } catch (error) {
      if (this.networkPassphrase !== Networks.TESTNET || !/not found/i.test(error instanceof Error ? error.message : "")) throw error;
      const funded = await fetch(`https://friendbot.stellar.org?addr=${wallet}`, { signal: AbortSignal.timeout(20_000) });
      if (!funded.ok) {
        throw new StellarExecutionError("Your wallet needs some test XLM for the network fee. Fund it on Testnet and try again.", "WALLET_NOT_FUNDED", false);
      }
      return this.rpc.getAccount(wallet);
    }
  }

  /** Reads contract state by simulation. Errors matching `missing` mean the value does not exist. */
  private async read(method: string, args: ReturnType<typeof nativeToScVal>[], missing?: RegExp): Promise<unknown> {
    const source = new Account(this.signer.publicKey(), "0");
    const transaction = new TransactionBuilder(source, { fee: "100", networkPassphrase: this.networkPassphrase })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const result = await this.rpc.simulateTransaction(transaction);
    if (Api.isSimulationError(result)) {
      if (missing?.test(result.error)) return null;
      throw new StellarExecutionError(`Soroban ${method} could not be read: ${result.error}`, "SOROBAN_NETWORK_ERROR", true);
    }
    return result.result ? scValToNative(result.result.retval) : null;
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
      return await this.send(method, prepared, Buffer.from(prepared.hash()).toString("hex"));
    } catch (error) {
      if (error instanceof StellarExecutionError) throw error;
      throw new StellarExecutionError(
        `Soroban ${method} could not be prepared: ${error instanceof Error ? error.message : String(error)}`,
        "SOROBAN_NETWORK_ERROR",
        true,
      );
    }
  }

  private async send(
    method: string,
    transaction: Parameters<RpcServer["sendTransaction"]>[0],
    transactionHash: string,
  ): Promise<StellarTransactionEvidence> {
    let lostReplies = 0;
    // Resending the same signed transaction is safe: Stellar applies it at most once.
    const persist = async <T>(request: () => Promise<T>): Promise<T> => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await request();
        } catch (error) {
          lostReplies += 1;
          if (attempt === NETWORK_ATTEMPTS) throw error;
          await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * attempt));
        }
      }
    };
    try {
      const submitted = await persist(() => this.rpc.sendTransaction(transaction));
      // After a lost reply, an error can simply mean the first copy was already applied, so look it up.
      if (submitted.status === "ERROR" && lostReplies === 0) {
        throw new StellarExecutionError(
          `Soroban ${method} submission failed`,
          "SOROBAN_SUBMISSION_FAILED",
          false,
          submitted.hash || transactionHash,
        );
      }
      const result = await persist(() => this.rpc.pollTransaction(transactionHash, {
        attempts: 30,
        sleepStrategy: (iteration) => Math.min(2_000, BasicSleepStrategy(iteration)),
      }));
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
        // It may have gone through, so callers must treat the outcome as unknown.
        transactionHash,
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
