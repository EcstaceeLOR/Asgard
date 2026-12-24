export type UUID = string;

export type StellarNetwork = "testnet" | "public";

export type AllocationStatus = "active" | "paused" | "archived";

export type PaymentRequestStatus =
  | "draft"
  | "pending_policy"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "reserved"
  | "settling"
  | "settled"
  | "cancelled"
  | "expired"
  | "failed";

export type ReservationStatus = "reserved" | "released" | "consumed" | "expired" | "failed";

export type ApprovalDecision = "approved" | "rejected";

export type SettlementStatus = "pending" | "submitted" | "confirmed" | "failed";

export type UserRole = "requester" | "approver" | "admin";

export type PolicyOutcome = "pass" | "fail" | "missing";

export interface Money {
  amount: bigint;
  assetCode: string;
  assetIssuer: string | null;
  decimals: number;
}

export interface Treasury {
  id: UUID;
  organizationId: UUID;
  name: string;
  network: StellarNetwork;
  publicKey: string | null;
  sorobanContractId: string | null;
  status: "active" | "paused";
}

export interface Asset {
  id: UUID;
  treasuryId: UUID;
  code: string;
  issuer: string | null;
  sorobanContractId: string | null;
  decimals: number;
  isStablecoin: boolean;
}

export interface Allocation {
  id: UUID;
  treasuryId: UUID;
  key: string;
  name: string;
  description: string | null;
  sorobanAllocationId: number | null;
  limitAmount: bigint;
  protectedReserveFloor: bigint;
  reservedAmount: bigint;
  spentAmount: bigint;
  status: AllocationStatus;
}

export interface Recipient {
  id: UUID;
  treasuryId: UUID;
  displayName: string;
  stellarAddress: string;
  approved: boolean;
}

export interface PaymentRequest {
  id: UUID;
  requestKey: string;
  treasuryId: UUID;
  allocationId: UUID | null;
  recipientId: UUID;
  assetId: UUID;
  amount: bigint;
  purpose: string;
  categoryKey: string;
  status: PaymentRequestStatus;
  requestedBy: UUID;
  expiresAt: Date | null;
}

export interface PolicyCheckResult {
  key: string;
  status: PolicyOutcome;
  passed: boolean;
  message: string;
  observed: Record<string, string | number | boolean | null>;
}

export interface PolicyConfig {
  version: number;
  maxSinglePaymentAmount: bigint;
  requiresApproval: boolean;
  enforceReserveFloor: boolean;
}

export interface PolicyEvaluation {
  outcome: PolicyOutcome;
  policyVersion: number | null;
  allocationId: UUID | null;
  requiresApproval: boolean | null;
  checks: PolicyCheckResult[];
  /** Present when Asgard chose the budget instead of the requester. */
  selection?: AllocationSelection;
}

export interface AllocationSelection {
  automatic: true;
  reason: string;
  considered: Array<{ allocationId: UUID; name: string; eligible: boolean; reasons: string[] }>;
}

export interface ApiMeta {
  requestId: string;
  timestamp: string;
}

export interface ApiSuccess<T> {
  data: T;
  meta: ApiMeta;
}

export interface ApiFailure {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta: ApiMeta;
}
