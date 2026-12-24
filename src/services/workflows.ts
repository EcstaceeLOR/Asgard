import type { Pool, PoolClient } from "pg";
import { ApiError } from "../api/errors.js";
import { requestIdBytes } from "../stellar/soroban.js";
import type { SorobanSettlementAdapter, StellarTransactionEvidence } from "../stellar/types.js";
import type { UserRole } from "../domain/types.js";

interface ActorRow {
  id: string;
  organization_id: string;
  role: UserRole;
}

interface ReservationContext {
  id: string;
  payment_request_id: string;
  payment_id: string;
  organization_id: string;
  requested_by: string;
  status: "reserved" | "released" | "consumed" | "expired" | "failed";
  payment_status: string;
  soroban_reservation_id: string | null;
  expires_at: Date | null;
}

export interface ApprovalQueueItem {
  id: string;
  requestKey: string;
  purpose: string;
  amount: bigint;
  status: string;
  categoryKey: string;
  allocationId: string | null;
  allocationName: string | null;
  recipientName: string;
  assetCode: string;
  assetDecimals: number;
  requestedBy: string;
  createdAt: Date;
  expiresAt: Date | null;
  policyResult: unknown;
}

export interface ReservationRecord {
  id: string;
  paymentRequestId: string;
  requestKey: string;
  purpose: string;
  amount: bigint;
  status: string;
  paymentStatus: string;
  allocationId: string;
  allocationName: string;
  recipientName: string;
  assetCode: string;
  assetDecimals: number;
  sorobanReservationId: string | null;
  reservedAt: Date;
  expiresAt: Date | null;
  releasedAt: Date | null;
  releaseReason: string | null;
  transactionHash: string | null;
}

export interface AuditRecord {
  id: string;
  entityType: string;
  entityId: string | null;
  eventType: string;
  source: string;
  actorName: string | null;
  payload: unknown;
  occurredAt: Date;
}

function toApproval(row: {
  id: string;
  request_key: string;
  purpose: string;
  amount: string;
  status: string;
  category_key: string;
  allocation_id: string | null;
  allocation_name: string | null;
  recipient_name: string;
  asset_code: string;
  asset_decimals: number;
  requested_by: string;
  created_at: Date;
  expires_at: Date | null;
  policy_result: unknown;
}): ApprovalQueueItem {
  return {
    id: row.id,
    requestKey: row.request_key,
    purpose: row.purpose,
    amount: BigInt(row.amount),
    status: row.status,
    categoryKey: row.category_key,
    allocationId: row.allocation_id,
    allocationName: row.allocation_name,
    recipientName: row.recipient_name,
    assetCode: row.asset_code,
    assetDecimals: row.asset_decimals,
    requestedBy: row.requested_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    policyResult: row.policy_result,
  };
}

function toReservation(row: {
  id: string;
  payment_request_id: string;
  request_key: string;
  purpose: string;
  amount: string;
  status: string;
  payment_status: string;
  allocation_id: string;
  allocation_name: string;
  recipient_name: string;
  asset_code: string;
  asset_decimals: number;
  soroban_reservation_id: string | null;
  reserved_at: Date;
  expires_at: Date | null;
  released_at: Date | null;
  release_reason: string | null;
  transaction_hash: string | null;
}): ReservationRecord {
  return {
    id: row.id,
    paymentRequestId: row.payment_request_id,
    requestKey: row.request_key,
    purpose: row.purpose,
    amount: BigInt(row.amount),
    status: row.status,
    paymentStatus: row.payment_status,
    allocationId: row.allocation_id,
    allocationName: row.allocation_name,
    recipientName: row.recipient_name,
    assetCode: row.asset_code,
    assetDecimals: row.asset_decimals,
    sorobanReservationId: row.soroban_reservation_id,
    reservedAt: row.reserved_at,
    expiresAt: row.expires_at,
    releasedAt: row.released_at,
    releaseReason: row.release_reason,
    transactionHash: row.transaction_hash,
  };
}

export class WorkflowService {
  constructor(
    private readonly pool: Pool,
    private readonly adapter: SorobanSettlementAdapter | null,
  ) {}

  async listApprovals(actorId: string): Promise<ApprovalQueueItem[]> {
    const client = await this.pool.connect();
    try {
      const actor = await this.getActor(client, actorId);
      if (actor.role !== "approver" && actor.role !== "admin") {
        throw new ApiError(403, "FORBIDDEN", "Only approvers and admins can view the approval queue");
      }
      const result = await client.query(`
        SELECT p.id, p.request_key, p.purpose, p.amount::text, p.status,
          p.category_key, p.allocation_id, a.name AS allocation_name,
          r.display_name AS recipient_name, ast.code AS asset_code, ast.decimals AS asset_decimals,
          requester.display_name AS requested_by, p.created_at, p.expires_at, p.policy_result
        FROM payment_requests p
        JOIN treasury_accounts t ON t.id = p.treasury_id
        LEFT JOIN allocations a ON a.id = p.allocation_id
        JOIN recipients r ON r.id = p.recipient_id
        JOIN assets ast ON ast.id = p.asset_id
        JOIN users requester ON requester.id = p.requested_by
        WHERE t.organization_id = $1 AND p.status IN ('pending_approval', 'approved')
        ORDER BY p.status = 'approved', p.created_at ASC
      `, [actor.organization_id]);
      return result.rows.map(toApproval);
    } finally {
      client.release();
    }
  }

  async listReservations(actorId: string, status?: string): Promise<ReservationRecord[]> {
    const client = await this.pool.connect();
    try {
      const actor = await this.getActor(client, actorId);
      const values: unknown[] = [actor.organization_id];
      const statusClause = status ? " AND res.status = $2" : "";
      if (status) values.push(status);
      const result = await client.query(`
        SELECT res.id, res.payment_request_id, p.request_key, p.purpose, res.amount::text,
          res.status, p.status AS payment_status, res.allocation_id, a.name AS allocation_name,
          r.display_name AS recipient_name, ast.code AS asset_code, ast.decimals AS asset_decimals,
          res.soroban_reservation_id, res.reserved_at,
          res.expires_at, res.released_at, res.release_reason,
          COALESCE(s.stellar_transaction_hash, res.transaction_hash) AS transaction_hash
        FROM reservations res
        JOIN payment_requests p ON p.id = res.payment_request_id
        JOIN treasury_accounts t ON t.id = p.treasury_id
        JOIN allocations a ON a.id = res.allocation_id
        JOIN recipients r ON r.id = p.recipient_id
        JOIN assets ast ON ast.id = p.asset_id
        LEFT JOIN settlements s ON s.payment_request_id = p.id
        WHERE t.organization_id = $1${statusClause}
        ORDER BY res.reserved_at DESC
      `, values);
      return result.rows.map(toReservation);
    } finally {
      client.release();
    }
  }

  async releaseReservation(actorId: string, reservationId: string, action: "cancel" | "expire"): Promise<ReservationRecord> {
    const client = await this.pool.connect();
    let context: ReservationContext;
    try {
      await client.query("BEGIN");
      const actor = await this.getActor(client, actorId);
      const result = await client.query<ReservationContext>(`
        SELECT res.id, res.payment_request_id, p.id AS payment_id, t.organization_id,
          p.requested_by, res.status, p.status AS payment_status,
          res.soroban_reservation_id, res.expires_at
        FROM reservations res
        JOIN payment_requests p ON p.id = res.payment_request_id
        JOIN treasury_accounts t ON t.id = p.treasury_id
        WHERE res.id = $1
        FOR UPDATE OF res, p
      `, [reservationId]);
      const row = result.rows[0];
      if (!row) throw new ApiError(404, "NOT_FOUND", "Reservation was not found");
      context = row;
      if (context.organization_id !== actor.organization_id) throw new ApiError(403, "FORBIDDEN", "The actor cannot mutate another organization’s reservation");
      if (action === "cancel" && actor.role !== "admin" && context.requested_by !== actor.id) throw new ApiError(403, "FORBIDDEN", "Only the requester or an admin can cancel this reservation");
      if (action === "expire" && actor.role !== "admin") throw new ApiError(403, "FORBIDDEN", "Only an admin can expire a reservation");
      if (context.status !== "reserved") throw new ApiError(409, "INVALID_STATE", `Reservation is ${context.status}, not reserved`);
      if (action === "cancel" && context.payment_status === "settling") throw new ApiError(409, "INVALID_STATE", "This payment is already being sent");
      if (action === "expire" && (!context.expires_at || context.expires_at.getTime() > Date.now())) throw new ApiError(409, "NOT_EXPIRED", "Reservation has not reached its expiry time");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    // A hold that never reached Soroban only exists here, so there is nothing to release on-chain.
    if (!context.soroban_reservation_id) return this.persistRelease(actorId, context, action, null);
    if (!this.adapter) throw new ApiError(503, "STELLAR_NOT_CONFIGURED", "STELLAR_SIGNER_SECRET is required before a reservation can be released");
    const requestBytes = requestIdBytes(context.payment_id);
    const evidence = action === "cancel"
      ? await this.adapter.cancel(requestBytes)
      : await this.adapter.expire(requestBytes);
    return this.persistRelease(actorId, context, action, evidence);
  }

  async listAudit(actorId: string): Promise<AuditRecord[]> {
    const client = await this.pool.connect();
    try {
      const actor = await this.getActor(client, actorId);
      const result = await client.query(`
        SELECT ae.id::text AS id, ae.entity_type, ae.entity_id::text, ae.event_type,
          ae.source::text, u.display_name AS actor_name, ae.payload, ae.occurred_at
        FROM audit_events ae
        LEFT JOIN users u ON u.id = ae.actor_user_id
        WHERE ae.organization_id = $1
        UNION ALL
        SELECT se.id::text, 'soroban_event', NULL, se.event_type, 'soroban', NULL,
          se.payload, se.observed_at
        FROM soroban_events se
        JOIN treasury_accounts t ON t.id = se.treasury_id
        WHERE t.organization_id = $1
        ORDER BY occurred_at DESC
        LIMIT 200
      `, [actor.organization_id]);
      return result.rows.map((row) => ({
        id: row.id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        eventType: row.event_type,
        source: row.source,
        actorName: row.actor_name,
        payload: row.payload,
        occurredAt: row.occurred_at,
      }));
    } finally {
      client.release();
    }
  }

  private async persistRelease(actorId: string, context: ReservationContext, action: "cancel" | "expire", evidence: StellarTransactionEvidence | null): Promise<ReservationRecord> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const status = action === "cancel" ? "released" : "expired";
      const paymentStatus = action === "cancel" ? "cancelled" : "expired";
      const reason = action === "cancel" ? "cancelled_by_requester" : "expired";
      await client.query(`
        UPDATE reservations
        SET status = $2, released_at = now(), release_reason = $3
        WHERE id = $1 AND status = 'reserved'
      `, [context.id, status, reason]);
      await client.query("UPDATE payment_requests SET status = $2 WHERE id = $1 AND status IN ('pending_approval', 'approved', 'reserved', 'settling')", [context.payment_request_id, paymentStatus]);
      await client.query(`
        INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, actor_user_id, source, payload)
        VALUES ($1, 'reservation', $2, $3, $4, $6::audit_source, $5::jsonb)
      `, [context.organization_id, context.id, `reservation_${action}`, actorId, JSON.stringify({ transactionHash: evidence?.transactionHash ?? null, explorerUrl: evidence?.explorerUrl ?? null }), evidence ? "stellar" : "api"]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    const records = await this.listReservations(actorId);
    const result = records.find((item) => item.id === context.id);
    if (!result) throw new ApiError(500, "INTERNAL_ERROR", "Released reservation was not returned");
    return result;
  }

  private async getActor(client: PoolClient, actorId: string): Promise<ActorRow> {
    const result = await client.query<ActorRow>("SELECT id, organization_id, role FROM users WHERE id = $1", [actorId]);
    const actor = result.rows[0];
    if (!actor) throw new ApiError(401, "UNAUTHENTICATED", "A valid x-user-id actor is required");
    return actor;
  }
}
