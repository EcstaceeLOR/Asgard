import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { ApiError } from "../api/errors.js";
import { requestIdBytes } from "../stellar/soroban.js";
import { StellarExecutionError } from "../stellar/types.js";
import type { ManagerCall, SorobanSettlementAdapter } from "../stellar/types.js";
import type { PaymentRequestService } from "./payment-requests.js";
import type { SettlementRecord, SettlementService } from "./settlement.js";

export type MandateScope = "manager" | "members";

export type ManagerAction =
  | { type: "approve_payment"; paymentRequestId: string }
  | { type: "grant_mandate"; allocationId: string; maxPayment: bigint; totalLimit: bigint; expiresAt: Date; scope: MandateScope }
  | { type: "revoke_mandate"; allocationId: string }
  | { type: "set_backup_amount"; allocationId: string; amount: bigint; reason: string };

export interface PreparedAction {
  actionId: string;
  transactionXdr: string;
  networkPassphrase: string;
}

interface PendingAction {
  actorId: string;
  action: ManagerAction;
  transactionHash: string;
  expiresAt: number;
}

const SIGNING_WINDOW_MS = 5 * 60 * 1000;

interface BudgetAmounts {
  soroban_allocation_id: number | null;
  protected_reserve_floor: string;
  unused_amount: string;
}

const BUDGET_AMOUNTS = `
  SELECT a.soroban_allocation_id, a.protected_reserve_floor::text, (a.limit_amount - a.reserved_amount - a.spent_amount)::text AS unused_amount
  FROM allocations a JOIN treasury_accounts t ON t.id = a.treasury_id
  WHERE a.id = $1 AND t.organization_id = $2 AND a.status = 'active'`;

function requireRoomFor(budget: BudgetAmounts | undefined, backupAmount: bigint): number {
  if (!budget || budget.soroban_allocation_id === null) throw new ApiError(404, "NOT_FOUND", "Budget was not found on Stellar");
  if (backupAmount > BigInt(budget.unused_amount)) {
    throw new ApiError(409, "NOT_ENOUGH_LEFT", "The backup amount cannot be more than what is left in this budget");
  }
  return budget.soroban_allocation_id;
}

/**
 * Actions only the financial manager's own wallet can authorize. The API prepares the Soroban
 * transaction, the wallet signs it, and the contract checks the signature. The API holds no key
 * that could stand in for it.
 */
export class ManagerActionService {
  /** Prepared transactions waiting for a signature. Losing them on restart only means retrying. */
  private readonly pending = new Map<string, PendingAction>();

  constructor(
    private readonly pool: Pool,
    private readonly adapter: SorobanSettlementAdapter | null,
    private readonly payments: PaymentRequestService,
    private readonly settlements: SettlementService,
  ) {}

  async prepare(actorId: string, action: ManagerAction): Promise<PreparedAction> {
    const { adapter, wallet, organizationId } = await this.requireManager(actorId);
    const call = await this.buildCall(adapter, organizationId, action);
    const prepared = await adapter.prepareForWallet(wallet, call);
    const now = Date.now();
    for (const [id, item] of this.pending) if (item.expiresAt <= now) this.pending.delete(id);
    const actionId = randomUUID();
    this.pending.set(actionId, { actorId, action, transactionHash: prepared.transactionHash, expiresAt: now + SIGNING_WINDOW_MS });
    return { actionId, transactionXdr: prepared.transactionXdr, networkPassphrase: prepared.networkPassphrase };
  }

  async submit(actorId: string, actionId: string, signedXdr: string): Promise<{ transactionHash: string; settlement: SettlementRecord | null }> {
    const { adapter, organizationId } = await this.requireManager(actorId);
    const pending = this.pending.get(actionId);
    if (!pending || pending.actorId !== actorId || pending.expiresAt <= Date.now()) {
      throw new ApiError(409, "ACTION_EXPIRED", "This request to sign has expired. Please try again.");
    }
    this.pending.delete(actionId);
    if (pending.action.type === "set_backup_amount") {
      const transactionHash = await this.changeBackupAmount(adapter, organizationId, actorId, pending.action, signedXdr, pending.transactionHash);
      return { transactionHash, settlement: null };
    }
    // Throws unless this is exactly the transaction that was prepared, now signed.
    const { action } = pending;
    const { transactionHash } = await adapter.submitSigned(signedXdr, pending.transactionHash).catch(async (error: unknown) => {
      // The reply can be lost after the approval went through. The contract knows which it was.
      if (action.type === "approve_payment" && error instanceof StellarExecutionError && error.retryable
        && await adapter.reservationStatus(requestIdBytes(action.paymentRequestId)) === "Approved") {
        return { transactionHash: pending.transactionHash };
      }
      throw error;
    });

    if (action.type === "approve_payment") {
      await this.payments.decide(actorId, action.paymentRequestId, {
        idempotencyKey: `wallet-approval-${actionId}`, decision: "approved", reason: null, transactionHash,
      });
      const { settlement } = await this.settlements.execute(actorId, action.paymentRequestId, `wallet-settlement-${actionId}`);
      return { transactionHash, settlement };
    }

    if (action.type === "grant_mandate") {
      await this.pool.query(`
        INSERT INTO agent_mandates (allocation_id, scope, granted_by, transaction_hash)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (allocation_id) DO UPDATE SET scope = EXCLUDED.scope, granted_by = EXCLUDED.granted_by,
          transaction_hash = EXCLUDED.transaction_hash, granted_at = now()
      `, [action.allocationId, action.scope, actorId, transactionHash]);
    } else {
      await this.pool.query("DELETE FROM agent_mandates WHERE allocation_id = $1", [action.allocationId]);
    }
    await this.pool.query(`
      INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, actor_user_id, source, payload)
      VALUES ($1, 'allocation', $2, $3, $4, 'stellar', $5::jsonb)
    `, [organizationId, action.allocationId, action.type === "grant_mandate" ? "agent_limit_granted" : "agent_limit_revoked", actorId,
      JSON.stringify(action.type === "grant_mandate"
        ? { transactionHash, scope: action.scope, maxPayment: action.maxPayment.toString(), totalLimit: action.totalLimit.toString(), expiresAt: action.expiresAt }
        : { transactionHash })]);
    return { transactionHash, settlement: null };
  }

  /** Keeps the budget locked until Stellar answers, so no payment is judged against the old amount. */
  private async changeBackupAmount(
    adapter: SorobanSettlementAdapter, organizationId: string, actorId: string,
    action: Extract<ManagerAction, { type: "set_backup_amount" }>, signedXdr: string, expectedHash: string,
  ): Promise<string> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const found = await client.query<BudgetAmounts>(`${BUDGET_AMOUNTS} FOR UPDATE OF a`, [action.allocationId, organizationId]);
      const budget = found.rows[0];
      const allocationId = requireRoomFor(budget, action.amount);
      const transactionHash = await adapter.submitSigned(signedXdr, expectedHash).then((sent) => sent.transactionHash, async (error: unknown) => {
        // The reply can be lost after the change went through. The contract knows which it was.
        if (error instanceof StellarExecutionError && error.retryable && await adapter.backupAmount(allocationId) === action.amount) return expectedHash;
        throw error;
      });
      await client.query("UPDATE allocations SET protected_reserve_floor = $2, updated_at = now() WHERE id = $1", [action.allocationId, action.amount.toString()]);
      await client.query(`
        INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, actor_user_id, source, payload)
        VALUES ($1, 'allocation', $2, 'backup_amount_changed', $3, 'stellar', $4::jsonb)
      `, [organizationId, action.allocationId, actorId, JSON.stringify({
        transactionHash, reason: action.reason, previousAmount: budget?.protected_reserve_floor, newAmount: action.amount.toString(),
      })]);
      await client.query("COMMIT");
      return transactionHash;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async buildCall(adapter: SorobanSettlementAdapter, organizationId: string, action: ManagerAction): Promise<ManagerCall> {
    if (action.type === "approve_payment") {
      const found = await this.pool.query<{ status: string }>(`
        SELECT p.status FROM payment_requests p JOIN treasury_accounts t ON t.id = p.treasury_id
        WHERE p.id = $1 AND t.organization_id = $2
      `, [action.paymentRequestId, organizationId]);
      const status = found.rows[0]?.status;
      if (!status) throw new ApiError(404, "NOT_FOUND", "Payment request was not found");
      if (status !== "pending_approval") throw new ApiError(409, "INVALID_STATE", `Payment request is ${status}, not pending_approval`);
      await this.payments.ensureHeldOnChain(action.paymentRequestId);
      return { method: "approve", requestId: requestIdBytes(action.paymentRequestId) };
    }

    if (action.type === "set_backup_amount") {
      const budget = (await this.pool.query<BudgetAmounts>(BUDGET_AMOUNTS, [action.allocationId, organizationId])).rows[0];
      const allocationId = requireRoomFor(budget, action.amount);
      if (budget?.protected_reserve_floor === action.amount.toString()) throw new ApiError(400, "INVALID_INPUT", "That is already the backup amount");
      return { method: action.type, allocationId, amount: action.amount };
    }

    const found = await this.pool.query<{ soroban_allocation_id: number | null }>(`
      SELECT a.soroban_allocation_id FROM allocations a JOIN treasury_accounts t ON t.id = a.treasury_id
      WHERE a.id = $1 AND t.organization_id = $2 AND a.status = 'active'
    `, [action.allocationId, organizationId]);
    const allocationId = found.rows[0]?.soroban_allocation_id;
    if (allocationId === undefined || allocationId === null) throw new ApiError(404, "NOT_FOUND", "Budget was not found on Stellar");
    if (action.type === "revoke_mandate") return { method: "revoke_mandate", allocationId };
    if (action.maxPayment <= 0n || action.totalLimit < action.maxPayment) {
      throw new ApiError(400, "INVALID_INPUT", "The total must be at least as large as the limit for one payment");
    }
    if (action.expiresAt.getTime() <= Date.now() + 60_000) throw new ApiError(400, "INVALID_INPUT", "Choose an end date in the future");
    return {
      method: "grant_mandate", allocationId, agent: adapter.signerPublicKey(),
      maxPayment: action.maxPayment, totalLimit: action.totalLimit,
      expiresAt: BigInt(Math.floor(action.expiresAt.getTime() / 1000)),
    };
  }

  private async requireManager(actorId: string): Promise<{ adapter: SorobanSettlementAdapter; wallet: string; organizationId: string }> {
    const found = await this.pool.query<{ role: string; wallet_address: string | null; organization_id: string }>(
      "SELECT role, wallet_address, organization_id FROM users WHERE id = $1", [actorId],
    );
    const actor = found.rows[0];
    if (!actor) throw new ApiError(401, "UNAUTHENTICATED", "Connect your wallet to continue.");
    if (actor.role !== "admin") throw new ApiError(403, "FORBIDDEN", "Only the financial manager can do this");
    const manager = await this.adapter?.manager() ?? null;
    if (!this.adapter || !manager) {
      throw new ApiError(409, "STELLAR_NOT_CONFIGURED", "This server is not connected to a contract with a financial manager");
    }
    if (actor.wallet_address !== manager) {
      throw new ApiError(403, "WRONG_WALLET", "Sign in with the wallet the contract knows as the financial manager");
    }
    return { adapter: this.adapter, wallet: manager, organizationId: actor.organization_id };
  }
}
