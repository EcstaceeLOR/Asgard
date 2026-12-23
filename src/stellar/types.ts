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

export interface SorobanSettlementAdapter {
  signerPublicKey(): string;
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
