import type { Pool, PoolClient } from "pg";
import { ApiError } from "../api/errors.js";
import { selectAllocation, type AllocationCandidate } from "../domain/allocation.js";
import { evaluatePaymentPolicy } from "../domain/policy.js";
import { requestIdBytes } from "../stellar/soroban.js";
import { StellarExecutionError, type ContractSource, type SorobanSettlementAdapter } from "../stellar/types.js";
import { canPerformMutation, type MutationAction } from "../domain/roles.js";
import type {
  Allocation,
  PaymentRequest,
  PolicyConfig,
  PolicyEvaluation,
  PaymentRequestStatus,
  UserRole,
} from "../domain/types.js";

interface ActorRow {
  id: string;
  organization_id: string;
  role: UserRole;
}

interface PaymentRequestRow {
  id: string;
  request_key: string;
  idempotency_key: string;
  treasury_id: string;
  allocation_id: string | null;
  recipient_id: string;
  asset_id: string;
  requested_by: string;
  amount: string;
  purpose: string;
  category_key: string;
  status: PaymentRequestStatus;
  policy_version: number | null;
  policy_result: PolicyEvaluation | null;
  expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface ApprovalRow {
  id: string;
  payment_request_id: string;
  approver_id: string;
  decision: "approved" | "rejected";
  reason: string | null;
  idempotency_key: string;
  decided_at: Date;
}

interface AllocationRow {
  id: string;
  treasury_id: string;
  allocation_key: string;
  name: string;
  description: string | null;
  soroban_allocation_id: number | null;
  limit_amount: string;
  protected_reserve_floor: string;
  reserved_amount: string;
  spent_amount: string;
  status: "active" | "paused" | "archived";
}

interface PolicyRow {
  version: number;
  max_single_payment_amount: string;
  requires_approval: boolean;
  enforce_reserve_floor: boolean;
}

interface RecipientRow {
  id: string;
  treasury_id: string;
  approved: boolean;
}

interface TreasuryRow {
  id: string;
  organization_id: string;
  status: "active" | "paused";
}

export interface CreatePaymentRequestInput {
  requestKey: string;
  idempotencyKey: string;
  treasuryId: string;
  allocationId: string | null;
  recipientId: string;
  assetId: string;
  amount: bigint;
  purpose: string;
  categoryKey: string;
  expiresAt: Date | null;
}

export interface DecidePaymentRequestInput {
  idempotencyKey: string;
  decision: "approved" | "rejected";
  reason: string | null;
  /** The approval signed by the financial manager's wallet, already confirmed on Soroban. */
  transactionHash?: string;
}

export interface PaymentRequestRecord extends PaymentRequest {
  idempotencyKey: string;
  policyVersion: number | null;
  policyResult: PolicyEvaluation | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ApprovalRecord {
  id: string;
  paymentRequestId: string;
  approverId: string;
  decision: "approved" | "rejected";
  reason: string | null;
  idempotencyKey: string;
  decidedAt: Date;
}

export interface PaymentRequestMutationResult {
  paymentRequest: PaymentRequestRecord;
  evaluation: PolicyEvaluation | null;
  approval: ApprovalRecord | null;
  idempotent: boolean;
}

function toAllocation(row: AllocationRow): Allocation {
  return {
    id: row.id,
    treasuryId: row.treasury_id,
    key: row.allocation_key,
    name: row.name,
    description: row.description,
    sorobanAllocationId: row.soroban_allocation_id,
    limitAmount: BigInt(row.limit_amount),
    protectedReserveFloor: BigInt(row.protected_reserve_floor),
    reservedAmount: BigInt(row.reserved_amount),
    spentAmount: BigInt(row.spent_amount),
    status: row.status,
  };
}

function toPaymentRequest(row: PaymentRequestRow): PaymentRequestRecord {
  return {
    id: row.id,
    requestKey: row.request_key,
    idempotencyKey: row.idempotency_key,
    treasuryId: row.treasury_id,
    allocationId: row.allocation_id,
    recipientId: row.recipient_id,
    assetId: row.asset_id,
    amount: BigInt(row.amount),
    purpose: row.purpose,
    categoryKey: row.category_key,
    status: row.status,
    requestedBy: row.requested_by,
    expiresAt: row.expires_at,
    policyVersion: row.policy_version,
    policyResult: row.policy_result,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toApproval(row: ApprovalRow): ApprovalRecord {
  return {
    id: row.id,
    paymentRequestId: row.payment_request_id,
    approverId: row.approver_id,
    decision: row.decision,
    reason: row.reason,
    idempotencyKey: row.idempotency_key,
    decidedAt: row.decided_at,
  };
}

function requireNonEmpty(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new ApiError(400, "INVALID_INPUT", `${field} is required`);
  return normalized;
}

function assertRole(actor: ActorRow, action: MutationAction): void {
  if (!canPerformMutation(actor.role, action)) {
    throw new ApiError(403, "FORBIDDEN", `Role ${actor.role} cannot perform ${action}`);
  }
}

const DEFAULT_HOLD_MS = 7 * 24 * 60 * 60 * 1000;

export class PaymentRequestService {
  constructor(
    private readonly pool: Pool,
    private readonly contracts: ContractSource = () => null,
  ) {}

  /** The contract of the organization the payment belongs to. */
  private async adapterFor(paymentRequestId: string): Promise<SorobanSettlementAdapter | null> {
    const found = await this.pool.query<{ id: string | null }>(`
      SELECT t.soroban_contract_id AS id FROM payment_requests p JOIN treasury_accounts t ON t.id = p.treasury_id WHERE p.id = $1
    `, [paymentRequestId]);
    return this.contracts(found.rows[0]?.id ?? null);
  }

  /**
   * Records a request and, when it passes policy, holds the money immediately so a
   * second pending request cannot commit the same funds. The hold is then mirrored
   * on Soroban.
   */
  async create(actorId: string, input: CreatePaymentRequestInput): Promise<PaymentRequestMutationResult> {
    const result = await this.createWithHold(actorId, input);
    if (!result.idempotent && result.evaluation?.outcome === "pass") {
      await this.reserveOnChain(result.paymentRequest.id);
    }
    return result;
  }

  private async createWithHold(actorId: string, input: CreatePaymentRequestInput): Promise<PaymentRequestMutationResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actor = await this.getActor(client, actorId);
      assertRole(actor, "create_payment_request");

      const normalized = {
        ...input,
        requestKey: requireNonEmpty(input.requestKey, "requestKey"),
        idempotencyKey: requireNonEmpty(input.idempotencyKey, "idempotencyKey"),
        purpose: requireNonEmpty(input.purpose, "purpose"),
        categoryKey: requireNonEmpty(input.categoryKey, "categoryKey"),
      };
      if (normalized.amount <= 0n) throw new ApiError(400, "INVALID_INPUT", "amount must be greater than zero");

      const existing = await this.findPaymentByIdempotency(client, normalized.idempotencyKey)
        ?? await this.findPaymentByRequestKey(client, normalized.requestKey);
      if (existing) {
        const existingTreasury = await this.getTreasury(client, existing.treasury_id);
        if (existingTreasury.organization_id !== actor.organization_id) {
          throw new ApiError(403, "FORBIDDEN", "The actor cannot access another organization’s payment request");
        }
        if (!this.sameCreateInput(existing, normalized)) {
          throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "The idempotency key or request key was reused with different payment data");
        }
        const existingApproval = await this.getLatestApproval(client, existing.id);
        await client.query("COMMIT");
        return {
          paymentRequest: toPaymentRequest(existing),
          evaluation: existing.policy_result,
          approval: existingApproval,
          idempotent: true,
        };
      }

      const treasury = await this.getTreasury(client, normalized.treasuryId);
      if (treasury.organization_id !== actor.organization_id) {
        throw new ApiError(403, "FORBIDDEN", "The actor cannot mutate another organization’s treasury");
      }
      if (treasury.status !== "active") {
        throw new ApiError(409, "TREASURY_PAUSED", "The treasury is not active");
      }

      const treasuryAsset = await this.getConfiguredAsset(client, treasury.id);
      const requestedAsset = await this.getAsset(client, normalized.assetId);
      const recipient = await this.getRecipient(client, normalized.recipientId);
      const named = normalized.allocationId === null ? null : await this.getAllocation(client, normalized.allocationId);
      // Refused outright: a recorded request would show this company another company's names.
      if ([recipient, named].some((item) => item && item.treasury_id !== treasury.id)) {
        throw new ApiError(404, "NOT_FOUND", "That budget or payee is not in this workspace");
      }
      const categoryExists = await this.categoryExists(client, treasury.id, normalized.categoryKey);

      const evaluate = async (allocation: AllocationRow | null): Promise<PolicyEvaluation> => {
        const recipientAllowed = allocation === null || recipient === null
          ? null
          : await this.linkExists(client, "allocation_recipients", "recipient_id", allocation.id, recipient.id);
        const categoryAllowed = allocation === null
          ? null
          : await this.categoryLinkExists(client, allocation.id, treasury.id, normalized.categoryKey);
        const policy = allocation === null ? null : await this.getLatestPolicy(client, allocation.id);

        return evaluatePaymentPolicy({
          treasuryId: treasury.id,
          treasuryAssetId: treasuryAsset?.id ?? null,
          requestedAssetId: requestedAsset?.id ?? null,
          allocation: allocation && toAllocation(allocation),
          allocationMatchesTreasury: allocation ? allocation.treasury_id === treasury.id : null,
          policy: policy ? {
            version: policy.version,
            maxSinglePaymentAmount: BigInt(policy.max_single_payment_amount),
            requiresApproval: policy.requires_approval,
            enforceReserveFloor: policy.enforce_reserve_floor,
          } satisfies PolicyConfig : null,
          recipient: recipient ? {
            id: recipient.id,
            treasuryId: recipient.treasury_id,
            approved: recipient.approved,
          } : null,
          recipientMatchesTreasury: recipient ? recipient.treasury_id === treasury.id : null,
          recipientAllowed,
          categoryExists,
          categoryAllowed,
          categoryKey: normalized.categoryKey,
          amount: normalized.amount,
        });
      };

      // Budget rows stay locked until commit, so concurrent requests are evaluated one
      // at a time and each sees the holds placed before it.
      let evaluation: PolicyEvaluation;
      if (normalized.allocationId === null) {
        const candidates: AllocationCandidate[] = [];
        for (const row of await this.lockActiveAllocations(client, treasury.id)) {
          candidates.push({ allocation: toAllocation(row), evaluation: await evaluate(row) });
        }
        const chosen = selectAllocation(normalized.purpose, candidates);
        evaluation = chosen
          ? { ...chosen.candidate.evaluation, selection: chosen.selection }
          : await evaluate(null);
      } else {
        evaluation = await evaluate(named);
      }
      const allocationId = evaluation.allocationId;
      const expiresAt = normalized.expiresAt ?? new Date(Date.now() + DEFAULT_HOLD_MS);
      if (expiresAt.getTime() <= Date.now()) {
        throw new ApiError(400, "INVALID_INPUT", "expiresAt must be in the future");
      }

      const status: PaymentRequestStatus = evaluation.outcome === "fail"
        ? "rejected"
        : evaluation.outcome === "missing"
          ? "pending_policy"
          : evaluation.requiresApproval === true
            ? "pending_approval"
            : "approved";

      const inserted = await client.query<PaymentRequestRow>(`
        INSERT INTO payment_requests (
          request_key, idempotency_key, treasury_id, allocation_id, recipient_id,
          asset_id, requested_by, amount, purpose, category_key, status,
          policy_version, policy_result, expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14)
        RETURNING id, request_key, idempotency_key, treasury_id, allocation_id,
          recipient_id, asset_id, requested_by, amount::text, purpose, category_key,
          status, policy_version, policy_result, expires_at, created_at, updated_at
      `, [
        normalized.requestKey,
        normalized.idempotencyKey,
        normalized.treasuryId,
        allocationId,
        normalized.recipientId,
        normalized.assetId,
        actor.id,
        normalized.amount.toString(),
        normalized.purpose,
        normalized.categoryKey,
        status,
        evaluation.policyVersion,
        JSON.stringify(evaluation),
        normalized.expiresAt,
      ]);

      const insertedRow = inserted.rows[0];
      if (!insertedRow) throw new ApiError(500, "INTERNAL_ERROR", "Payment request was not returned after insertion");
      const paymentRequest = toPaymentRequest(insertedRow);
      if (evaluation.outcome === "pass" && allocationId !== null) {
        await client.query(`
          INSERT INTO reservations (payment_request_id, allocation_id, amount, status, expires_at)
          VALUES ($1, $2, $3, 'reserved', $4)
        `, [paymentRequest.id, allocationId, normalized.amount.toString(), expiresAt]);
      }
      await this.writeAudit(client, actor.organization_id, paymentRequest.id, "payment_request_created", actor.id, {
        status,
        policyOutcome: evaluation.outcome,
        policyVersion: evaluation.policyVersion,
        policy: evaluation,
      });
      await client.query("COMMIT");
      return { paymentRequest, evaluation, approval: null, idempotent: false };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async decide(actorId: string, paymentRequestId: string, input: DecidePaymentRequestInput): Promise<PaymentRequestMutationResult> {
    // The contract decides who approved, so an approval counts only once it is recorded there.
    const adapter = input.decision === "approved" ? await this.adapterFor(paymentRequestId) : null;
    if (adapter && await adapter.manager()
      && await adapter.reservationStatus(requestIdBytes(paymentRequestId)) !== "Approved") {
      throw new ApiError(409, "WALLET_SIGNATURE_REQUIRED", "The financial manager must approve this payment with their own wallet");
    }
    const result = await this.recordDecision(actorId, paymentRequestId, input);
    if (!result.idempotent && input.decision === "rejected") await this.releaseOnChain(paymentRequestId);
    return result;
  }

  /** The contract can approve only what it holds, so a hold that was deferred is placed now. */
  async ensureHeldOnChain(paymentRequestId: string): Promise<void> {
    const adapter = await this.adapterFor(paymentRequestId);
    if (!adapter) return;
    const requestBytes = requestIdBytes(paymentRequestId);
    if (await adapter.reservationStatus(requestBytes) === null) await this.reserveOnChain(paymentRequestId);
    const status = await adapter.reservationStatus(requestBytes);
    if (status !== "Pending") {
      throw new ApiError(409, status === "Approved" ? "ALREADY_APPROVED" : "HOLD_NOT_READY", status === null
        ? "The money could not be held on Stellar. Please try again in a moment."
        : `This payment is already ${status.toLowerCase()} on Stellar`);
    }
  }

  /** Mirrors the hold on Soroban. If the network is unavailable, settlement reserves later. */
  private async reserveOnChain(paymentRequestId: string): Promise<void> {
    const context = await this.pool.query<{
      organization_id: string; soroban_contract_id: string | null; soroban_allocation_id: number | null;
      stellar_address: string; amount: string; category_key: string; expires_at: Date;
    }>(`
      SELECT t.organization_id, t.soroban_contract_id, a.soroban_allocation_id,
        r.stellar_address, p.amount::text, p.category_key, res.expires_at
      FROM payment_requests p
      JOIN reservations res ON res.payment_request_id = p.id AND res.status = 'reserved'
      JOIN allocations a ON a.id = res.allocation_id
      JOIN treasury_accounts t ON t.id = p.treasury_id
      JOIN recipients r ON r.id = p.recipient_id
      WHERE p.id = $1
    `, [paymentRequestId]);
    const row = context.rows[0];
    const adapter = this.contracts(row?.soroban_contract_id ?? null);
    if (!adapter || !row || row.soroban_allocation_id === null) return;

    const requestBytes = requestIdBytes(paymentRequestId);
    let transactionHash: string | undefined;
    let failure: string | null = null;
    try {
      const evidence = await adapter.reserve({
        requester: adapter.signerPublicKey(),
        requestId: requestBytes,
        allocationId: row.soroban_allocation_id,
        recipient: row.stellar_address,
        amount: BigInt(row.amount),
        category: row.category_key,
        expiresAt: BigInt(Math.floor(row.expires_at.getTime() / 1000)),
      });
      transactionHash = evidence.transactionHash;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      // An unconfirmed transaction may still land, so treat the hold as on-chain.
      if (error instanceof StellarExecutionError && error.retryable) transactionHash = error.transactionHash;
    }
    if (transactionHash) {
      await this.pool.query(
        "UPDATE reservations SET soroban_reservation_id = $2, transaction_hash = $3 WHERE payment_request_id = $1",
        [paymentRequestId, Buffer.from(requestBytes).toString("hex"), transactionHash],
      );
    }
    await this.pool.query(`
      INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, source, payload)
      VALUES ($1, 'payment_request', $2, $3, 'stellar', $4::jsonb)
    `, [row.organization_id, paymentRequestId,
      failure === null ? "funds_reserved_on_chain" : "on_chain_reservation_deferred",
      JSON.stringify({ transactionHash: transactionHash ?? null, message: failure })]);
  }

  /** Frees the Soroban hold after a rejection. If this fails, the hold lapses at its expiry. */
  private async releaseOnChain(paymentRequestId: string): Promise<void> {
    const adapter = await this.adapterFor(paymentRequestId);
    if (!adapter) return;
    const held = await this.pool.query<{ organization_id: string }>(`
      SELECT t.organization_id
      FROM reservations res
      JOIN payment_requests p ON p.id = res.payment_request_id
      JOIN treasury_accounts t ON t.id = p.treasury_id
      WHERE res.payment_request_id = $1 AND res.soroban_reservation_id IS NOT NULL
    `, [paymentRequestId]);
    const row = held.rows[0];
    if (!row) return;
    let transactionHash: string | null = null;
    let failure: string | null = null;
    try {
      transactionHash = (await adapter.cancel(requestIdBytes(paymentRequestId))).transactionHash;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    await this.pool.query(`
      INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, source, payload)
      VALUES ($1, 'payment_request', $2, $3, 'stellar', $4::jsonb)
    `, [row.organization_id, paymentRequestId,
      failure === null ? "funds_released_on_chain" : "on_chain_release_failed",
      JSON.stringify({ transactionHash, message: failure })]);
  }

  private async recordDecision(actorId: string, paymentRequestId: string, input: DecidePaymentRequestInput): Promise<PaymentRequestMutationResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actor = await this.getActor(client, actorId);
      assertRole(actor, input.decision === "approved" ? "approve_payment_request" : "reject_payment_request");
      const idempotencyKey = requireNonEmpty(input.idempotencyKey, "idempotencyKey");
      const existingApproval = await this.getApprovalByIdempotency(client, idempotencyKey);
      if (existingApproval) {
        const existingPayment = await this.getPayment(client, existingApproval.payment_request_id, false);
        const existingTreasury = await this.getTreasury(client, existingPayment.treasury_id);
        if (existingTreasury.organization_id !== actor.organization_id) {
          throw new ApiError(403, "FORBIDDEN", "The actor cannot access another organization’s approval");
        }
        if (existingApproval.payment_request_id !== paymentRequestId
          || existingApproval.approver_id !== actor.id
          || existingApproval.decision !== input.decision
          || existingApproval.reason !== input.reason) {
          throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "The approval idempotency key was reused with different approval data");
        }
        await client.query("COMMIT");
        return {
          paymentRequest: toPaymentRequest(existingPayment),
          evaluation: existingPayment.policy_result,
          approval: toApproval(existingApproval),
          idempotent: true,
        };
      }

      const payment = await this.getPayment(client, paymentRequestId, true);
      const treasury = await this.getTreasury(client, payment.treasury_id);
      if (treasury.organization_id !== actor.organization_id) {
        throw new ApiError(403, "FORBIDDEN", "The actor cannot mutate another organization’s payment request");
      }
      if (payment.status !== "pending_approval") {
        throw new ApiError(409, "INVALID_STATE", `Payment request is ${payment.status}, not pending_approval`);
      }
      if (actor.role === "approver" && payment.requested_by === actor.id) {
        throw new ApiError(403, "FORBIDDEN", "An approver cannot approve or reject their own payment request");
      }
      if (payment.policy_result?.outcome !== "pass") {
        throw new ApiError(409, "POLICY_NOT_PASSED", "Only a payment with a passing policy result can be approved");
      }
      if (input.decision === "rejected" && !input.reason?.trim()) {
        throw new ApiError(400, "INVALID_INPUT", "A rejection reason is required");
      }

      const inserted = await client.query<ApprovalRow>(`
        INSERT INTO approvals (payment_request_id, approver_id, decision, reason, idempotency_key, transaction_hash)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, payment_request_id, approver_id, decision, reason, idempotency_key, decided_at
      `, [paymentRequestId, actor.id, input.decision, input.reason, idempotencyKey, input.transactionHash ?? null]);

      if (input.decision === "approved") {
        const lapsed = await client.query(
          "SELECT 1 FROM reservations WHERE payment_request_id = $1 AND (status <> 'reserved' OR expires_at <= now())",
          [paymentRequestId],
        );
        if (lapsed.rowCount) throw new ApiError(409, "HOLD_EXPIRED", "The money held for this request has been released or has expired");
      } else {
        await client.query(`
          UPDATE reservations SET status = 'released', released_at = now(), release_reason = 'rejected'
          WHERE payment_request_id = $1 AND status = 'reserved'
        `, [paymentRequestId]);
      }

      const nextStatus: PaymentRequestStatus = input.decision === "approved" ? "approved" : "rejected";
      const updated = await client.query<PaymentRequestRow>(`
        UPDATE payment_requests
        SET status = $2
        WHERE id = $1
        RETURNING id, request_key, idempotency_key, treasury_id, allocation_id,
          recipient_id, asset_id, requested_by, amount::text, purpose, category_key,
          status, policy_version, policy_result, expires_at, created_at, updated_at
      `, [paymentRequestId, nextStatus]);
      const updatedRow = updated.rows[0];
      const insertedApproval = inserted.rows[0];
      if (!updatedRow || !insertedApproval) {
        throw new ApiError(500, "INTERNAL_ERROR", "Payment approval was not persisted");
      }
      const paymentRequest = toPaymentRequest(updatedRow);
      const approval = toApproval(insertedApproval);
      await this.writeAudit(client, actor.organization_id, paymentRequest.id, `payment_request_${input.decision}`, actor.id, {
        approvalId: approval.id,
        reason: input.reason,
      });
      await client.query("COMMIT");
      return {
        paymentRequest,
        evaluation: paymentRequest.policyResult,
        approval,
        idempotent: false,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async get(actorId: string, paymentRequestId: string): Promise<PaymentRequestMutationResult> {
    const client = await this.pool.connect();
    try {
      const actor = await this.getActor(client, actorId);
      const payment = await this.getPayment(client, paymentRequestId, false);
      const treasury = await this.getTreasury(client, payment.treasury_id);
      if (treasury.organization_id !== actor.organization_id) {
        throw new ApiError(403, "FORBIDDEN", "The actor cannot read another organization’s payment request");
      }
      return {
        paymentRequest: toPaymentRequest(payment),
        evaluation: payment.policy_result,
        approval: await this.getLatestApproval(client, payment.id),
        idempotent: false,
      };
    } finally {
      client.release();
    }
  }

  private async getActor(client: PoolClient, actorId: string): Promise<ActorRow> {
    const result = await client.query<ActorRow>(
      "SELECT id, organization_id, role FROM users WHERE id = $1",
      [actorId],
    );
    const actor = result.rows[0];
    if (!actor) throw new ApiError(401, "UNAUTHENTICATED", "A valid x-user-id actor is required");
    return actor;
  }

  private async getTreasury(client: PoolClient, treasuryId: string): Promise<TreasuryRow> {
    const result = await client.query<TreasuryRow>(
      "SELECT id, organization_id, status FROM treasury_accounts WHERE id = $1",
      [treasuryId],
    );
    const treasury = result.rows[0];
    if (!treasury) throw new ApiError(404, "NOT_FOUND", "Treasury was not found");
    return treasury;
  }

  private async getConfiguredAsset(client: PoolClient, treasuryId: string): Promise<{ id: string } | null> {
    const result = await client.query<{ id: string }>(`
      SELECT id FROM assets
      WHERE treasury_id = $1
      ORDER BY is_stablecoin DESC, created_at ASC
      LIMIT 1
    `, [treasuryId]);
    return result.rows[0] ?? null;
  }

  private async getAsset(client: PoolClient, assetId: string): Promise<{ id: string; treasury_id: string } | null> {
    const result = await client.query<{ id: string; treasury_id: string }>(
      "SELECT id, treasury_id FROM assets WHERE id = $1",
      [assetId],
    );
    return result.rows[0] ?? null;
  }

  private async getAllocation(client: PoolClient, allocationId: string): Promise<AllocationRow | null> {
    const result = await client.query<AllocationRow>(`
      SELECT id, treasury_id, allocation_key, name, description, soroban_allocation_id,
        limit_amount::text, protected_reserve_floor::text,
        reserved_amount::text, spent_amount::text, status
      FROM allocations WHERE id = $1
      FOR UPDATE
    `, [allocationId]);
    return result.rows[0] ?? null;
  }

  private async lockActiveAllocations(client: PoolClient, treasuryId: string): Promise<AllocationRow[]> {
    const result = await client.query<AllocationRow>(`
      SELECT id, treasury_id, allocation_key, name, description, soroban_allocation_id,
        limit_amount::text, protected_reserve_floor::text,
        reserved_amount::text, spent_amount::text, status
      FROM allocations WHERE treasury_id = $1 AND status = 'active'
      ORDER BY id
      FOR UPDATE
    `, [treasuryId]);
    return result.rows;
  }

  private async getRecipient(client: PoolClient, recipientId: string): Promise<RecipientRow | null> {
    const result = await client.query<RecipientRow>(
      "SELECT id, treasury_id, approved FROM recipients WHERE id = $1",
      [recipientId],
    );
    return result.rows[0] ?? null;
  }

  private async categoryExists(client: PoolClient, treasuryId: string, categoryKey: string): Promise<boolean> {
    const result = await client.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM expense_categories WHERE treasury_id = $1 AND key = $2) AS exists",
      [treasuryId, categoryKey],
    );
    return result.rows[0]?.exists ?? false;
  }

  private async categoryLinkExists(client: PoolClient, allocationId: string, treasuryId: string, categoryKey: string): Promise<boolean> {
    const result = await client.query<{ exists: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM allocation_categories ac
        JOIN expense_categories c ON c.id = ac.category_id
        WHERE ac.allocation_id = $1 AND c.treasury_id = $2 AND c.key = $3
      ) AS exists
    `, [allocationId, treasuryId, categoryKey]);
    return result.rows[0]?.exists ?? false;
  }

  private async linkExists(
    client: PoolClient,
    table: "allocation_recipients",
    column: "recipient_id",
    allocationId: string,
    relatedId: string,
  ): Promise<boolean> {
    const result = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM ${table} WHERE allocation_id = $1 AND ${column} = $2) AS exists`,
      [allocationId, relatedId],
    );
    return result.rows[0]?.exists ?? false;
  }

  private async getLatestPolicy(client: PoolClient, allocationId: string): Promise<PolicyRow | null> {
    const result = await client.query<PolicyRow>(`
      SELECT version, max_single_payment_amount::text,
        requires_approval, enforce_reserve_floor
      FROM policy_configs
      WHERE allocation_id = $1 AND effective_from <= now()
      ORDER BY version DESC, effective_from DESC
      LIMIT 1
    `, [allocationId]);
    return result.rows[0] ?? null;
  }

  private async findPaymentByIdempotency(client: PoolClient, key: string): Promise<PaymentRequestRow | null> {
    const result = await client.query<PaymentRequestRow>(this.paymentSelect("idempotency_key"), [key]);
    return result.rows[0] ?? null;
  }

  private async findPaymentByRequestKey(client: PoolClient, key: string): Promise<PaymentRequestRow | null> {
    const result = await client.query<PaymentRequestRow>(this.paymentSelect("request_key"), [key]);
    return result.rows[0] ?? null;
  }

  private async getPayment(client: PoolClient, id: string, forUpdate: boolean): Promise<PaymentRequestRow> {
    const result = await client.query<PaymentRequestRow>(`${this.paymentSelect("id", forUpdate)} `, [id]);
    const payment = result.rows[0];
    if (!payment) throw new ApiError(404, "NOT_FOUND", "Payment request was not found");
    return payment;
  }

  private paymentSelect(column: "idempotency_key" | "request_key" | "id", forUpdate = false): string {
    return `
      SELECT id, request_key, idempotency_key, treasury_id, allocation_id,
        recipient_id, asset_id, requested_by, amount::text, purpose, category_key,
        status, policy_version, policy_result, expires_at, created_at, updated_at
      FROM payment_requests WHERE ${column} = $1${forUpdate ? " FOR UPDATE" : ""}
    `;
  }

  private async getApprovalByIdempotency(client: PoolClient, key: string): Promise<ApprovalRow | null> {
    const result = await client.query<ApprovalRow>(`
      SELECT id, payment_request_id, approver_id, decision, reason, idempotency_key, decided_at
      FROM approvals WHERE idempotency_key = $1
    `, [key]);
    return result.rows[0] ?? null;
  }

  private async getLatestApproval(client: PoolClient, paymentRequestId: string): Promise<ApprovalRecord | null> {
    const result = await client.query<ApprovalRow>(`
      SELECT id, payment_request_id, approver_id, decision, reason, idempotency_key, decided_at
      FROM approvals WHERE payment_request_id = $1
      ORDER BY decided_at DESC, id DESC
      LIMIT 1
    `, [paymentRequestId]);
    return result.rows[0] ? toApproval(result.rows[0]) : null;
  }

  private async writeAudit(
    client: PoolClient,
    organizationId: string,
    entityId: string,
    eventType: string,
    actorUserId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await client.query(`
      INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, actor_user_id, source, payload)
      VALUES ($1, 'payment_request', $2, $3, $4, 'api', $5::jsonb)
    `, [organizationId, entityId, eventType, actorUserId, JSON.stringify(payload)]);
  }

  private sameCreateInput(row: PaymentRequestRow, input: CreatePaymentRequestInput): boolean {
    const existingExpiry = row.expires_at?.toISOString() ?? null;
    const requestedExpiry = input.expiresAt?.toISOString() ?? null;
    return row.request_key === input.requestKey
      && row.idempotency_key === input.idempotencyKey
      && row.treasury_id === input.treasuryId
      && (input.allocationId === null ? row.policy_result?.selection !== undefined || row.allocation_id === null : row.allocation_id === input.allocationId)
      && row.recipient_id === input.recipientId
      && row.asset_id === input.assetId
      && row.amount === input.amount.toString()
      && row.purpose === input.purpose
      && row.category_key === input.categoryKey
      && existingExpiry === requestedExpiry;
  }
}
