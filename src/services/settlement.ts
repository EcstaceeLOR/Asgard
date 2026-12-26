import type { Pool, PoolClient } from "pg";
import { ApiError } from "../api/errors.js";
import type { PaymentRequestStatus, SettlementStatus, UserRole } from "../domain/types.js";
import { requestIdBytes, settlementReferenceBytes } from "../stellar/soroban.js";
import { StellarExecutionError } from "../stellar/types.js";
import type { ContractSource, SorobanSettlementAdapter, StellarTransactionEvidence } from "../stellar/types.js";

interface SettlementContextRow {
  payment_id: string;
  request_key: string;
  payment_status: PaymentRequestStatus;
  treasury_id: string;
  organization_id: string;
  soroban_contract_id: string | null;
  allocation_id: string | null;
  soroban_allocation_id: number | null;
  allocation_key: string | null;
  recipient_address: string;
  amount: string;
  category_key: string;
  expires_at: Date | null;
  hold_status: string | null;
  hold_soroban_id: string | null;
  hold_transaction_hash: string | null;
  approval_transaction_hash: string | null;
}

interface SettlementRow {
  id: string;
  payment_request_id: string;
  idempotency_key: string;
  status: SettlementStatus;
  stellar_transaction_hash: string | null;
  stellar_ledger: number | null;
  settled_amount: string | null;
  failure_code: string | null;
  failure_message: string | null;
  reservation_transaction_hash: string | null;
  approval_transaction_hash: string | null;
  explorer_url: string | null;
  failure_retryable: boolean;
  submitted_at: Date | null;
  confirmed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface ActorRow {
  id: string;
  organization_id: string;
  role: UserRole;
}

export interface SettlementRecord {
  id: string;
  paymentRequestId: string;
  idempotencyKey: string;
  status: SettlementStatus;
  transactionHash: string | null;
  ledger: number | null;
  settledAmount: bigint | null;
  failureCode: string | null;
  failureMessage: string | null;
  reservationTransactionHash: string | null;
  approvalTransactionHash: string | null;
  explorerUrl: string | null;
  failureRetryable: boolean;
  submittedAt: Date | null;
  confirmedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SettlementMutationResult {
  settlement: SettlementRecord;
  idempotent: boolean;
}

function toRecord(row: SettlementRow): SettlementRecord {
  return {
    id: row.id,
    paymentRequestId: row.payment_request_id,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    transactionHash: row.stellar_transaction_hash,
    ledger: row.stellar_ledger,
    settledAmount: row.settled_amount === null ? null : BigInt(row.settled_amount),
    failureCode: row.failure_code,
    failureMessage: row.failure_message,
    reservationTransactionHash: row.reservation_transaction_hash,
    approvalTransactionHash: row.approval_transaction_hash,
    explorerUrl: row.explorer_url,
    failureRetryable: row.failure_retryable,
    submittedAt: row.submitted_at,
    confirmedAt: row.confirmed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function safePayload(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "bigint") return item.toString();
    if (item instanceof Uint8Array) return Buffer.from(item).toString("hex");
    return item;
  }));
}

export class SettlementService {
  constructor(
    private readonly pool: Pool,
    private readonly contracts: ContractSource,
  ) {}

  async execute(actorId: string, paymentRequestId: string, idempotencyKey: string): Promise<SettlementMutationResult> {
    const client = await this.pool.connect();
    let context: SettlementContextRow;
    let settlement: SettlementRow;
    try {
      await client.query("BEGIN");
      const actor = await this.getActor(client, actorId);
      if (actor.role !== "admin") {
        throw new ApiError(403, "FORBIDDEN", "Only an admin can start settlement execution");
      }
      context = await this.getContext(client, paymentRequestId, true);
      if (context.organization_id !== actor.organization_id) {
        throw new ApiError(403, "FORBIDDEN", "The actor cannot settle another organization’s payment request");
      }

      const existing = await this.getSettlementByPayment(client, paymentRequestId);
      if (existing) {
        if (existing.idempotency_key !== idempotencyKey) {
          throw new ApiError(409, "SETTLEMENT_ALREADY_STARTED", "This payment request already has a settlement attempt");
        }
        await client.query("COMMIT");
        return { settlement: toRecord(existing), idempotent: true };
      }

      if (context.payment_status !== "approved") {
        throw new ApiError(409, "INVALID_STATE", `Payment request is ${context.payment_status}, not approved`);
      }
      if (context.hold_status !== null && context.hold_status !== "reserved") {
        throw new ApiError(409, "HOLD_RELEASED", "The money held for this payment has already been released");
      }
      if (!idempotencyKey.trim()) throw new ApiError(400, "INVALID_INPUT", "idempotencyKey is required");

      const inserted = await client.query<SettlementRow>(`
        INSERT INTO settlements (payment_request_id, idempotency_key, status)
        VALUES ($1, $2, 'pending')
        RETURNING id, payment_request_id, idempotency_key, status, stellar_transaction_hash,
          stellar_ledger, settled_amount::text, failure_code, failure_message,
          reservation_transaction_hash, approval_transaction_hash, explorer_url,
          failure_retryable, submitted_at, confirmed_at, created_at, updated_at
      `, [paymentRequestId, idempotencyKey.trim()]);
      const insertedRow = inserted.rows[0];
      if (!insertedRow) throw new ApiError(500, "INTERNAL_ERROR", "Settlement record was not created");
      settlement = insertedRow;
      await client.query("UPDATE payment_requests SET status = 'settling' WHERE id = $1", [paymentRequestId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    if (context.soroban_contract_id === null || context.soroban_allocation_id === null || context.allocation_id === null) {
      return this.fail(
        paymentRequestId,
        settlement.id,
        "SOROBAN_MAPPING_MISSING",
        "The payment allocation must be mapped to a deployed Soroban treasury contract",
        false,
      );
    }
    const adapter = this.contracts(context.soroban_contract_id);
    if (!adapter) {
      return this.fail(
        paymentRequestId,
        settlement.id,
        "STELLAR_NOT_CONFIGURED",
        "STELLAR_SIGNER_SECRET is required before a live settlement can be submitted",
        false,
      );
    }

    const requestBytes = requestIdBytes(context.payment_id);
    let reserved = false;
    let approved = false;
    let reservationEvidence: StellarTransactionEvidence | null = null;
    let approvalEvidence: StellarTransactionEvidence | null = null;
    let settlementEvidence: StellarTransactionEvidence | null = null;
    let stage: "reserve" | "approve" | "settle" = "reserve";
    const expiresAt = context.expires_at ?? new Date(Date.now() + 60 * 60 * 1000);
    try {
      const alreadyHeld = context.hold_soroban_id !== null && context.hold_transaction_hash !== null;
      if (expiresAt.getTime() <= Date.now()) {
        if (alreadyHeld) await adapter.expire(requestBytes);
        return this.fail(paymentRequestId, settlement.id, "PAYMENT_EXPIRED", "Payment request expiry is in the past", false);
      }
      if (alreadyHeld) {
        // The money was held on Soroban when the request was made.
        reservationEvidence = { transactionHash: context.hold_transaction_hash ?? "", ledger: null, explorerUrl: "", events: [] };
        reserved = true;
        await this.linkHold(settlement.id, reservationEvidence.transactionHash);
      } else {
        reservationEvidence = await adapter.reserve({
          requester: adapter.signerPublicKey(),
          requestId: requestBytes,
          allocationId: context.soroban_allocation_id,
          recipient: context.recipient_address,
          amount: BigInt(context.amount),
          category: context.category_key,
          expiresAt: BigInt(Math.floor(expiresAt.getTime() / 1000)),
        });
        reserved = true;
        await this.recordReservation(paymentRequestId, context.allocation_id, BigInt(context.amount), requestBytes, expiresAt, reservationEvidence);
      }

      stage = "approve";
      const approvedByWallet = context.approval_transaction_hash !== null
        || await adapter.reservationStatus(requestBytes) === "Approved";
      approvalEvidence = approvedByWallet
        ? { transactionHash: context.approval_transaction_hash ?? "", ledger: null, explorerUrl: "", events: [] }
        : await adapter.approve(requestBytes);
      approved = true;
      if (approvalEvidence.transactionHash) await this.updateSettlementEvidence(settlement.id, { approvalTransactionHash: approvalEvidence.transactionHash });

      stage = "settle";
      settlementEvidence = await adapter.settle(requestBytes, settlementReferenceBytes(paymentRequestId));
      await this.confirm(paymentRequestId, settlement.id, BigInt(context.amount), reservationEvidence, approvalEvidence, settlementEvidence);
      return { settlement: await this.getSettlementRecord(settlement.id), idempotent: false };
    } catch (error) {
      if (settlementEvidence && reservationEvidence && approvalEvidence) {
        await this.markSubmitted(
          paymentRequestId,
          settlement.id,
          BigInt(context.amount),
          reservationEvidence,
          approvalEvidence,
          settlementEvidence,
        );
        return { settlement: await this.getSettlementRecord(settlement.id), idempotent: false };
      }
      const executionError = error instanceof StellarExecutionError
        ? error
        : new StellarExecutionError(error instanceof Error ? error.message : String(error), "SETTLEMENT_FAILED", false);
      if (executionError.retryable && executionError.transactionHash) {
        if (stage === "reserve" && !reserved) {
          await this.recordReservation(
            paymentRequestId,
            context.allocation_id,
            BigInt(context.amount),
            requestBytes,
            expiresAt,
            { transactionHash: executionError.transactionHash, ledger: null, explorerUrl: "", events: [] },
          );
        }
        await this.markUnknownSubmitted(paymentRequestId, settlement.id, stage, executionError.transactionHash);
        return { settlement: await this.getSettlementRecord(settlement.id), idempotent: false };
      }
      let releaseError: Error | null = null;
      if (reserved) {
        try {
          if (approved) await adapter.fail(requestBytes, "settlement_failed");
          else await adapter.cancel(requestBytes);
        } catch (cleanupError) {
          releaseError = cleanupError instanceof Error ? cleanupError : new Error(String(cleanupError));
        }
      }
      const message = releaseError
        ? `${executionError.message}; reservation release also failed: ${releaseError.message}`
        : executionError.message;
      return this.fail(paymentRequestId, settlement.id, releaseError ? "RELEASE_FAILED" : executionError.code, message, executionError.retryable);
    }
  }

  /**
   * Pays a held request under the financial manager's signed limit. Returns false, leaving the
   * request waiting for approval, when the contract does not allow it.
   */
  async payUnderMandate(paymentRequestId: string): Promise<boolean> {
    const client = await this.pool.connect();
    let context: SettlementContextRow;
    let settlementId: string;
    let adapter: SorobanSettlementAdapter | null;
    try {
      await client.query("BEGIN");
      context = await this.getContext(client, paymentRequestId, true);
      if (context.payment_status !== "pending_approval" || context.hold_status !== "reserved"
        || context.hold_soroban_id === null || context.hold_transaction_hash === null) {
        await client.query("ROLLBACK");
        return false;
      }
      adapter = this.contracts(context.soroban_contract_id);
      if (!adapter) {
        await client.query("ROLLBACK");
        return false;
      }
      const inserted = await client.query<{ id: string }>(`
        INSERT INTO settlements (payment_request_id, idempotency_key, status, authorized_by, reservation_transaction_hash)
        VALUES ($1, $2, 'pending', 'agent_mandate', $3) RETURNING id
      `, [paymentRequestId, `agent-mandate-${paymentRequestId}`, context.hold_transaction_hash]);
      settlementId = inserted.rows[0]?.id ?? "";
      await client.query("UPDATE payment_requests SET status = 'settling' WHERE id = $1", [paymentRequestId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    const hold: StellarTransactionEvidence = { transactionHash: context.hold_transaction_hash ?? "", ledger: null, explorerUrl: "", events: [] };
    let paid: StellarTransactionEvidence;
    try {
      paid = await adapter.agentPay(requestIdBytes(paymentRequestId), settlementReferenceBytes(paymentRequestId));
    } catch (error) {
      if (error instanceof StellarExecutionError && error.retryable && error.transactionHash) {
        await this.markUnknownSubmitted(paymentRequestId, settlementId, "settle", error.transactionHash);
        return true;
      }
      await this.returnToApproval(context, settlementId, error instanceof Error ? error.message : String(error));
      return false;
    }
    try {
      await this.confirm(paymentRequestId, settlementId, BigInt(context.amount), hold, null, paid);
    } catch {
      await this.markSubmitted(paymentRequestId, settlementId, BigInt(context.amount), hold, null, paid);
    }
    return true;
  }

  private async returnToApproval(context: SettlementContextRow, settlementId: string, message: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM settlements WHERE id = $1", [settlementId]);
      await client.query("UPDATE payment_requests SET status = 'pending_approval' WHERE id = $1 AND status = 'settling'", [context.payment_id]);
      await client.query(`
        INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, source, payload)
        VALUES ($1, 'payment_request', $2, 'agent_payment_declined', 'stellar', $3::jsonb)
      `, [context.organization_id, context.payment_id, JSON.stringify({ message })]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async get(actorId: string, paymentRequestId: string): Promise<SettlementRecord | null> {
    const client = await this.pool.connect();
    try {
      const actor = await this.getActor(client, actorId);
      const context = await this.getContext(client, paymentRequestId, false);
      if (context.organization_id !== actor.organization_id) {
        throw new ApiError(403, "FORBIDDEN", "The actor cannot view another organization’s settlement");
      }
      const row = await this.getSettlementByPayment(client, paymentRequestId);
      return row ? toRecord(row) : null;
    } finally {
      client.release();
    }
  }

  private async fail(
    paymentRequestId: string,
    settlementId: string,
    code: string,
    message: string,
    retryable: boolean,
  ): Promise<SettlementMutationResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<SettlementRow>(`
        UPDATE settlements
        SET status = 'failed', failure_code = $2, failure_message = $3,
          failure_retryable = $4, updated_at = now()
        WHERE id = $1
        RETURNING id, payment_request_id, idempotency_key, status, stellar_transaction_hash,
          stellar_ledger, settled_amount::text, failure_code, failure_message,
          reservation_transaction_hash, approval_transaction_hash, explorer_url,
          failure_retryable, submitted_at, confirmed_at, created_at, updated_at
      `, [settlementId, code, message, retryable]);
      await client.query("UPDATE payment_requests SET status = 'failed' WHERE id = $1", [paymentRequestId]);
      await client.query("UPDATE reservations SET status = 'failed', released_at = now(), release_reason = $2 WHERE payment_request_id = $1 AND status = 'reserved'", [paymentRequestId, code]);
      const context = await this.getContext(client, paymentRequestId, false);
      await client.query(`
        INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, actor_user_id, source, payload)
        VALUES ($1, 'settlement', $2, 'settlement_failed', NULL, 'stellar', $3::jsonb)
      `, [context.organization_id, settlementId, JSON.stringify({ code, message, retryable })]);
      await client.query("COMMIT");
      const row = result.rows[0];
      if (!row) throw new ApiError(500, "INTERNAL_ERROR", "Settlement failure was not persisted");
      return { settlement: toRecord(row), idempotent: false };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async confirm(
    paymentRequestId: string,
    settlementId: string,
    amount: bigint,
    reservation: StellarTransactionEvidence,
    approval: StellarTransactionEvidence | null,
    final: StellarTransactionEvidence,
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        UPDATE settlements
        SET status = 'confirmed', stellar_transaction_hash = $2, stellar_ledger = $3,
          settled_amount = $4, reservation_transaction_hash = $5,
          approval_transaction_hash = $6, explorer_url = $7,
          submitted_at = COALESCE(submitted_at, now()), confirmed_at = now(), updated_at = now()
        WHERE id = $1
      `, [settlementId, final.transactionHash, final.ledger, amount.toString(), reservation.transactionHash, approval?.transactionHash || null, final.explorerUrl]);
      await client.query("UPDATE payment_requests SET status = 'settled' WHERE id = $1", [paymentRequestId]);
      await client.query("UPDATE reservations SET status = 'consumed', released_at = NULL, release_reason = NULL WHERE payment_request_id = $1", [paymentRequestId]);
      await this.writeEvents(client, paymentRequestId, [reservation, ...(approval ? [approval] : []), final]);
      const context = await this.getContext(client, paymentRequestId, false);
      await client.query(`
        INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, actor_user_id, source, payload)
        VALUES ($1, 'settlement', $2, 'settlement_confirmed', NULL, 'stellar', $3::jsonb)
      `, [context.organization_id, settlementId, JSON.stringify({
        transactionHash: final.transactionHash,
        ledger: final.ledger,
        explorerUrl: final.explorerUrl,
        amount: amount.toString(),
        authorizedBy: approval ? "manager" : "agent_mandate",
      })]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async markSubmitted(
    paymentRequestId: string,
    settlementId: string,
    amount: bigint,
    reservation: StellarTransactionEvidence,
    approval: StellarTransactionEvidence | null,
    final: StellarTransactionEvidence,
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        UPDATE settlements
        SET status = 'submitted', stellar_transaction_hash = $2, stellar_ledger = $3,
          settled_amount = $4, reservation_transaction_hash = $5,
          approval_transaction_hash = $6, explorer_url = $7,
          submitted_at = COALESCE(submitted_at, now()), updated_at = now()
        WHERE id = $1
      `, [settlementId, final.transactionHash, final.ledger, amount.toString(), reservation.transactionHash, approval?.transactionHash || null, final.explorerUrl]);
      await client.query("UPDATE payment_requests SET status = 'settling' WHERE id = $1", [paymentRequestId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async markUnknownSubmitted(
    paymentRequestId: string,
    settlementId: string,
    stage: "reserve" | "approve" | "settle",
    transactionHash: string,
  ): Promise<void> {
    const column = stage === "reserve"
      ? "reservation_transaction_hash"
      : stage === "approve"
        ? "approval_transaction_hash"
        : "stellar_transaction_hash";
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE settlements SET status = 'submitted', ${column} = $2, submitted_at = COALESCE(submitted_at, now()), updated_at = now() WHERE id = $1`,
        [settlementId, transactionHash],
      );
      await client.query("UPDATE payment_requests SET status = 'settling' WHERE id = $1", [paymentRequestId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async recordReservation(
    paymentRequestId: string,
    allocationId: string,
    amount: bigint,
    requestBytes: Uint8Array,
    expiresAt: Date,
    evidence: StellarTransactionEvidence,
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query(`
        INSERT INTO reservations (payment_request_id, allocation_id, amount, status, soroban_reservation_id, expires_at, transaction_hash)
        VALUES ($1, $2, $3, 'reserved', $4, $5, $6)
        ON CONFLICT (payment_request_id) DO UPDATE SET
          status = 'reserved', soroban_reservation_id = EXCLUDED.soroban_reservation_id,
          expires_at = EXCLUDED.expires_at, transaction_hash = EXCLUDED.transaction_hash,
          released_at = NULL, release_reason = NULL
      `, [paymentRequestId, allocationId, amount.toString(), Buffer.from(requestBytes).toString("hex"), expiresAt, evidence.transactionHash]);
      await client.query(
        "UPDATE settlements SET reservation_transaction_hash = $2, submitted_at = COALESCE(submitted_at, now()), updated_at = now() WHERE payment_request_id = $1",
        [paymentRequestId, evidence.transactionHash],
      );
    } finally {
      client.release();
    }
  }

  private async linkHold(settlementId: string, transactionHash: string): Promise<void> {
    await this.pool.query(
      "UPDATE settlements SET reservation_transaction_hash = $2, submitted_at = COALESCE(submitted_at, now()), updated_at = now() WHERE id = $1",
      [settlementId, transactionHash],
    );
  }

  private async updateSettlementEvidence(settlementId: string, input: { approvalTransactionHash: string }): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("UPDATE settlements SET approval_transaction_hash = $2, submitted_at = COALESCE(submitted_at, now()), updated_at = now() WHERE id = $1", [settlementId, input.approvalTransactionHash]);
    } finally {
      client.release();
    }
  }

  private async getActor(client: PoolClient, actorId: string): Promise<ActorRow> {
    const result = await client.query<ActorRow>("SELECT id, organization_id, role FROM users WHERE id = $1", [actorId]);
    const actor = result.rows[0];
    if (!actor) throw new ApiError(401, "UNAUTHENTICATED", "A valid actor is required");
    return actor;
  }

  private async getContext(client: PoolClient, paymentRequestId: string, forUpdate: boolean): Promise<SettlementContextRow> {
    const result = await client.query<SettlementContextRow>(`
      SELECT p.id AS payment_id, p.request_key, p.status AS payment_status,
        t.id AS treasury_id, t.organization_id, t.soroban_contract_id,
        p.allocation_id, a.soroban_allocation_id, a.allocation_key,
        r.stellar_address AS recipient_address, p.amount::text, p.category_key,
        COALESCE(res.expires_at, p.expires_at) AS expires_at, res.status::text AS hold_status,
        res.soroban_reservation_id AS hold_soroban_id, res.transaction_hash AS hold_transaction_hash,
        (SELECT ap.transaction_hash FROM approvals ap
          WHERE ap.payment_request_id = p.id AND ap.decision = 'approved' ORDER BY ap.decided_at DESC LIMIT 1) AS approval_transaction_hash
      FROM payment_requests p
      JOIN treasury_accounts t ON t.id = p.treasury_id
      LEFT JOIN allocations a ON a.id = p.allocation_id
      JOIN recipients r ON r.id = p.recipient_id
      LEFT JOIN reservations res ON res.payment_request_id = p.id
      WHERE p.id = $1${forUpdate ? " FOR UPDATE OF p" : ""}
    `, [paymentRequestId]);
    const context = result.rows[0];
    if (!context) throw new ApiError(404, "NOT_FOUND", "Payment request was not found");
    return context;
  }

  private async getSettlementByPayment(client: PoolClient, paymentRequestId: string): Promise<SettlementRow | null> {
    const result = await client.query<SettlementRow>(`
      SELECT id, payment_request_id, idempotency_key, status, stellar_transaction_hash,
        stellar_ledger, settled_amount::text, failure_code, failure_message,
        reservation_transaction_hash, approval_transaction_hash, explorer_url,
        failure_retryable, submitted_at, confirmed_at, created_at, updated_at
      FROM settlements WHERE payment_request_id = $1
    `, [paymentRequestId]);
    return result.rows[0] ?? null;
  }

  private async getSettlementRecord(settlementId: string): Promise<SettlementRecord> {
    const client = await this.pool.connect();
    try {
      const result = await client.query<SettlementRow>(`
        SELECT id, payment_request_id, idempotency_key, status, stellar_transaction_hash,
          stellar_ledger, settled_amount::text, failure_code, failure_message,
          reservation_transaction_hash, approval_transaction_hash, explorer_url,
          failure_retryable, submitted_at, confirmed_at, created_at, updated_at
        FROM settlements WHERE id = $1
      `, [settlementId]);
      const row = result.rows[0];
      if (!row) throw new ApiError(404, "NOT_FOUND", "Settlement was not found");
      return toRecord(row);
    } finally {
      client.release();
    }
  }

  private async writeEvents(client: PoolClient, paymentRequestId: string, evidence: StellarTransactionEvidence[]): Promise<void> {
    const context = await this.getContext(client, paymentRequestId, false);
    for (const item of evidence) {
      if (item.ledger === null) continue;
      const events = safePayload(item.events);
      await client.query(`
        INSERT INTO soroban_events (treasury_id, contract_id, event_id, event_type, transaction_hash, ledger, payload)
        VALUES ($1, $2, $3, 'transaction', $4, $5, $6::jsonb)
        ON CONFLICT (contract_id, event_id) DO NOTHING
      `, [context.treasury_id, context.soroban_contract_id, `${item.transactionHash}:transaction`, item.transactionHash, item.ledger ?? 0, JSON.stringify(events)]);
    }
  }
}
