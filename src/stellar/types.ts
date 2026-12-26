export interface StellarTransactionEvidence {
  transactionHash: string;
  ledger: number | null;
  explorerUrl: string;
  events: unknown[];
}

export interface SorobanReservationInput {
  requester: string;
  requestId: Uint8Array;
  allocationId: number;
  recipient: string;
  amount: bigint;
  category: string;
  expiresAt: bigint;
}

export interface OnChainMandate {
  agent: string;
  maxPayment: bigint;
  totalLimit: bigint;
  spent: bigint;
  expiresAt: bigint;
}

/** Contract calls that need the financial manager's own signature. */
export type ManagerCall =
  | { method: "approve"; requestId: Uint8Array }
  | { method: "grant_mandate"; allocationId: number; agent: string; maxPayment: bigint; totalLimit: bigint; expiresAt: bigint }
  | { method: "revoke_mandate"; allocationId: number }
  | { method: "set_backup_amount"; allocationId: number; amount: bigint }
  | { method: "remove_budget"; allocationId: number }
  | {
    method: "create_budget"; allocationId: number; name: string; limit: bigint; backupAmount: bigint; maxPayment: bigint;
    categories: string[]; recipients: string[];
  }
  | { method: "add_budget_money"; allocationId: number; amount: bigint }
  | { method: "set_payee"; recipient: string; allocationIds: number[] }
  | { method: "upgrade"; wasmHash: string };

export interface WalletTransaction {
  transactionXdr: string;
  transactionHash: string;
  networkPassphrase: string;
}

export interface SorobanSettlementAdapter {
  signerPublicKey(): string;
  /** The only wallet that can approve payments, or null on a contract without one. */
  manager(): Promise<string | null>;
  reservationStatus(requestId: Uint8Array): Promise<string | null>;
  mandate(allocationId: number): Promise<OnChainMandate | null>;
  /** Whether a transaction whose reply was lost went through after all. */
  confirmed(transactionHash: string): Promise<boolean>;
  /** The number the contract will give the next budget. */
  nextBudgetNumber(): Promise<number>;
  /** Money in the contract that no budget has claimed. */
  /** Everything the contract holds. */
  balance(): Promise<bigint>;
  /** What no budget has claimed. Below zero when budgets were promised more than there is. */
  unassignedAmount(): Promise<bigint>;
  /** Whether a wallet can hold the treasury asset. */
  canReceive(address: string): Promise<boolean>;
  /** Hash of newer contract code waiting for the manager's signature, or null when up to date. */
  pendingUpdate(): Promise<string | null>;
  agentPay(requestId: Uint8Array, settlementRef: Uint8Array): Promise<StellarTransactionEvidence>;
  prepareForWallet(wallet: string, call: ManagerCall): Promise<WalletTransaction>;
  submitSigned(signedXdr: string, expectedHash: string): Promise<StellarTransactionEvidence>;
  reserve(input: SorobanReservationInput): Promise<StellarTransactionEvidence>;
  approve(requestId: Uint8Array): Promise<StellarTransactionEvidence>;
  settle(requestId: Uint8Array, settlementRef: Uint8Array): Promise<StellarTransactionEvidence>;
  cancel(requestId: Uint8Array): Promise<StellarTransactionEvidence>;
  expire(requestId: Uint8Array): Promise<StellarTransactionEvidence>;
  fail(requestId: Uint8Array, reason: string): Promise<StellarTransactionEvidence>;
}

/** Finds the adapter for an organization's contract. Null when the server has no key or there is no contract. */
export type ContractSource<T = SorobanSettlementAdapter> = (contractId: string | null) => T | null;

export interface ClassicPaymentInput {
  destination: string;
  amount: bigint;
}

export interface ClassicPaymentAdapter {
  sendPayment(input: ClassicPaymentInput): Promise<StellarTransactionEvidence>;
}

export class StellarExecutionError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly retryable: boolean,
    public readonly transactionHash?: string,
  ) {
    super(message);
    this.name = "StellarExecutionError";
  }
}
