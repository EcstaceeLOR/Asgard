import { createHash } from "node:crypto";
import {
  Account,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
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

const address = (value: string) => nativeToScVal(value, { type: "address" });
const u32 = (value: number) => nativeToScVal(value, { type: "u32" });
const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
const symbol = (value: string) => nativeToScVal(value, { type: "symbol" });

/** The arguments that follow the manager's own address. */
function callArguments(call: ManagerCall): xdr.ScVal[] {
  switch (call.method) {
    case "approve": return [nativeToScVal(call.requestId, { type: "bytes" })];
    case "revoke_mandate": return [u32(call.allocationId)];
    case "set_backup_amount": return [u32(call.allocationId), i128(call.amount)];
    case "remove_budget": return [u32(call.allocationId)];
    case "add_budget_money": return [u32(call.allocationId), i128(call.amount)];
    case "set_payee": return [address(call.recipient), xdr.ScVal.scvVec(call.allocationIds.map(u32))];
    case "upgrade": return [nativeToScVal(Buffer.from(call.wasmHash, "hex"), { type: "bytes" })];
    case "grant_mandate": return [
      u32(call.allocationId), address(call.agent), i128(call.maxPayment), i128(call.totalLimit), nativeToScVal(call.expiresAt, { type: "u64" }),
    ];
    case "create_budget": return [
      u32(call.allocationId), symbol(call.name), i128(call.limit), i128(call.backupAmount), i128(call.maxPayment),
      xdr.ScVal.scvVec(call.categories.map(symbol)), xdr.ScVal.scvVec(call.recipients.map(address)),
    ];
  }
}

/** One signer means one sequence number, so its transactions are sent strictly in turn. */
export class SignerQueue {
  private last: Promise<unknown> = Promise.resolve();

  add<T>(task: () => Promise<T>): Promise<T> {
    const run = this.last.then(task);
    this.last = run.catch(() => undefined);
    return run;
  }
}

export class SorobanContractAdapter implements SorobanSettlementAdapter {
  private readonly contract: Contract;
  private readonly signer: Keypair;
  private readonly networkPassphrase: string;
  private readonly explorerBaseUrl: string;
  private knownManager: string | null = null;
  private upToDate = false;

  constructor(
    private readonly rpc: RpcServer,
    contractId: string,
    signerSecret: string,
    network: StellarNetwork,
    private readonly retryDelayMs = 1_000,
    private readonly latestWasmHash: string | null = null,
    /** Shared by every contract the same key signs for. */
    private readonly queue = new SignerQueue(),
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

  async confirmed(transactionHash: string): Promise<boolean> {
    const result = await this.rpc.pollTransaction(transactionHash, { attempts: 15, sleepStrategy: () => 2_000 });
    return result.status === Api.GetTransactionStatus.SUCCESS;
  }

  async nextBudgetNumber(): Promise<number> {
    const ids = await this.read("list_allocation_ids", []) as number[];
    return Math.max(0, ...ids) + 1;
  }

  async balance(): Promise<bigint> {
    return await this.read("treasury_balance", []) as bigint;
  }

  async unassignedAmount(): Promise<bigint> {
    return await this.read("unassigned_amount", []) as bigint;
  }

  async canReceive(address: string): Promise<boolean> {
    return this.holdsCoin(address, new Contract(await this.read("asset", []) as string));
  }

  /** The asset contract cannot report a balance for a wallet that has not added the asset. */
  async holdsCoin(wallet: string, asset = this.contract): Promise<boolean> {
    return await this.read("balance", [address(wallet)], /trustline|account entry|Error\(Contract, #(6|13)\)/i, asset) !== null;
  }

  async exists(): Promise<boolean> {
    return (await this.rpc.getLedgerEntries(this.contract.getFootprint())).entries.length > 0;
  }

  async codeHash(): Promise<string> {
    return createHash("sha256").update(await this.rpc.getContractWasmByContractId(this.contract.contractId())).digest("hex");
  }

  /** Hands a newly deployed contract to its manager. Continues where an earlier attempt stopped. */
  async setUp(manager: string, assetContractId: string): Promise<number> {
    const signer = address(this.signer.publicKey());
    const { sequence } = await this.rpc.getLatestLedger();
    const admin = await this.read("admin", [], /Error\(Contract, #\d+\)/);
    if (admin === null) await this.invoke("initialize", [signer, address(assetContractId)]);
    else if (admin !== this.signer.publicKey()) throw new Error("The contract belongs to someone else");
    const current = await this.manager();
    if (current === null) {
      await this.invoke("set_settlement_operator", [signer, signer, xdr.ScVal.scvBool(true)]);
      // Last, because it takes every other setup right away from the server.
      await this.invoke("set_manager", [signer, address(manager)]);
    } else if (current !== manager) throw new Error("The contract has another manager");
    return sequence;
  }

  deposit(amount: bigint): Promise<StellarTransactionEvidence> {
    return this.invoke("deposit", [address(this.signer.publicKey()), i128(amount)]);
  }

  async pendingUpdate(): Promise<string | null> {
    if (!this.latestWasmHash) return null;
    if (!this.upToDate) {
      const code = await this.rpc.getContractWasmByContractId(this.contract.contractId());
      this.upToDate = createHash("sha256").update(code).digest("hex") === this.latestWasmHash;
    }
    return this.upToDate ? null : this.latestWasmHash;
  }

  async prepareForWallet(wallet: string, call: ManagerCall): Promise<WalletTransaction> {
    const args = [address(wallet), ...callArguments(call)];
    try {
      const account = await this.fundedAccount(wallet);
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
  async fundedAccount(wallet: string) {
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
  private async read(method: string, args: ReturnType<typeof nativeToScVal>[], missing?: RegExp, contract = this.contract): Promise<unknown> {
    const source = new Account(this.signer.publicKey(), "0");
    const transaction = new TransactionBuilder(source, { fee: "100", networkPassphrase: this.networkPassphrase })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const result = await this.rpc.simulateTransaction(transaction);
    if (Api.isSimulationError(result)) {
      if (missing?.test(result.error)) return null;
      throw new StellarExecutionError(`Soroban ${method} could not be read: ${result.error}`, "SOROBAN_NETWORK_ERROR", true);
    }
    return result.result ? scValToNative(result.result.retval) : null;
  }

  private invoke(method: string, args: ReturnType<typeof nativeToScVal>[]): Promise<StellarTransactionEvidence> {
    return this.run(method, this.contract.call(method, ...args));
  }

  /** Signs with the server's key, plus the keys of any other accounts the operations act for. */
  run(method: string, operations: xdr.Operation | xdr.Operation[], alsoSign: Keypair[] = []): Promise<StellarTransactionEvidence> {
    return this.queue.add(() => this.submit(method, [operations].flat(), alsoSign));
  }

  private async submit(method: string, operations: xdr.Operation[], alsoSign: Keypair[]): Promise<StellarTransactionEvidence> {
    try {
      const account = await this.rpc.getAccount(this.signer.publicKey());
      const builder = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: this.networkPassphrase });
      for (const operation of operations) builder.addOperation(operation);
      const raw = builder.setTimeout(60).build();
      // Only contract calls need preparing. Ordinary Stellar operations cannot be.
      const prepared = alsoSign.length ? raw : await this.rpc.prepareTransaction(raw);
      prepared.sign(this.signer, ...alsoSign);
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
