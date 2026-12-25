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
  | { method: "set_backup_amount"; allocationId: number; amount: bigint };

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
  backupAmount(allocationId: number): Promise<bigint | null>;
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
