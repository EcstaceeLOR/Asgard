import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { ApiError } from "../api/errors.js";
import { requestIdBytes } from "../stellar/soroban.js";
import { StellarExecutionError } from "../stellar/types.js";
import type { ContractSource, ManagerCall, SorobanSettlementAdapter } from "../stellar/types.js";
import { BudgetChangeService, type BudgetChange } from "./budget-changes.js";
import type { PaymentRequestService } from "./payment-requests.js";
import { contractOf } from "./workspaces.js";
import type { SettlementRecord, SettlementService } from "./settlement.js";

export type MandateScope = "manager" | "members";

export type ManagerAction =
  | { type: "approve_payment"; paymentRequestId: string }
  | { type: "grant_mandate"; allocationId: string; maxPayment: bigint; totalLimit: bigint; expiresAt: Date; scope: MandateScope }
  | { type: "revoke_mandate"; allocationId: string }
  | { type: "upgrade_contract" }
  | BudgetChange;

export interface PreparedAction {
  actionId: string;
  transactionXdr: string;
  networkPassphrase: string;
}

interface PendingAction {
  actorId: string;
  action: ManagerAction;
  call: ManagerCall;
  transactionHash: string;
  expiresAt: number;
}

const SIGNING_WINDOW_MS = 5 * 60 * 1000;
const BUDGET_CHANGES: readonly string[] = ["set_backup_amount", "create_budget", "add_money", "remove_budget", "set_payee"] satisfies BudgetChange["type"][];

function isBudgetChange(action: ManagerAction): action is BudgetChange {
  return BUDGET_CHANGES.includes(action.type);
}

/**
 * Actions only the financial manager's own wallet can authorize. The API prepares the Soroban
 * transaction, the wallet signs it, and the contract checks the signature. The API holds no key
 * that could stand in for it.
 */
export class ManagerActionService {
  /** Prepared transactions waiting for a signature. Losing them on restart only means retrying. */
  private readonly pending = new Map<string, PendingAction>();

  private readonly budgets: BudgetChangeService;

  constructor(
    private readonly pool: Pool,
    private readonly contracts: ContractSource,
    private readonly payments: PaymentRequestService,
    private readonly settlements: SettlementService,
  ) {
    this.budgets = new BudgetChangeService(pool);
  }

  async prepare(actorId: string, action: ManagerAction): Promise<PreparedAction> {
    const { adapter, wallet, organizationId } = await this.requireManager(actorId);
    const call = await this.buildCall(adapter, organizationId, action);
    const prepared = await adapter.prepareForWallet(wallet, call);
    const now = Date.now();
    for (const [id, item] of this.pending) if (item.expiresAt <= now) this.pending.delete(id);
    const actionId = randomUUID();
    this.pending.set(actionId, { actorId, action, call, transactionHash: prepared.transactionHash, expiresAt: now + SIGNING_WINDOW_MS });
    return { actionId, transactionXdr: prepared.transactionXdr, networkPassphrase: prepared.networkPassphrase };
  }

  async submit(actorId: string, actionId: string, signedXdr: string): Promise<{ transactionHash: string; settlement: SettlementRecord | null }> {
    const { adapter, organizationId } = await this.requireManager(actorId);
    const pending = this.pending.get(actionId);
    if (!pending || pending.actorId !== actorId || pending.expiresAt <= Date.now()) {
      throw new ApiError(409, "ACTION_EXPIRED", "This request to sign has expired. Please try again.");
    }
    this.pending.delete(actionId);
    const { action } = pending;
    if (isBudgetChange(action)) {
      const transactionHash = await this.budgets.apply(adapter, organizationId, actorId, action, pending.call, signedXdr, pending.transactionHash);
      return { transactionHash, settlement: null };
    }
    // Throws unless this is exactly the transaction that was prepared, now signed.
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

    if (action.type === "upgrade_contract") {
      await this.pool.query(`
        INSERT INTO audit_events (organization_id, entity_type, event_type, actor_user_id, source, payload)
        VALUES ($1, 'treasury', 'contract_upgraded', $2, 'stellar', $3::jsonb)
      `, [organizationId, actorId, JSON.stringify({ transactionHash })]);
      return { transactionHash, settlement: null };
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

  /** The total balance, the part no budget has claimed, and whether newer contract code is waiting for the manager. */
  async contractState(organizationId: string): Promise<{ balance: bigint; unassignedAmount: bigint; updateWaiting: boolean } | null> {
    const adapter = await this.adapterFor(organizationId);
    if (!adapter) return null;
    const [balance, unassignedAmount, update] = await Promise.all([
      adapter.balance(), adapter.unassignedAmount(), adapter.pendingUpdate(),
    ]);
    return { balance, unassignedAmount, updateWaiting: update !== null };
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

    if (action.type === "upgrade_contract") {
      const wasmHash = await adapter.pendingUpdate();
      if (!wasmHash) throw new ApiError(409, "INVALID_STATE", "Your contract is already up to date");
      return { method: "upgrade", wasmHash };
    }
    if (isBudgetChange(action)) return this.budgets.plan(adapter, organizationId, action);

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

  private async adapterFor(organizationId: string): Promise<SorobanSettlementAdapter | null> {
    return this.contracts(await contractOf(this.pool, organizationId));
  }

  private async requireManager(actorId: string): Promise<{ adapter: SorobanSettlementAdapter; wallet: string; organizationId: string }> {
    const found = await this.pool.query<{ role: string; wallet_address: string | null; organization_id: string }>(
      "SELECT role, wallet_address, organization_id FROM users WHERE id = $1", [actorId],
    );
    const actor = found.rows[0];
    if (!actor) throw new ApiError(401, "UNAUTHENTICATED", "Connect your wallet to continue.");
    if (actor.role !== "admin") throw new ApiError(403, "FORBIDDEN", "Only the financial manager can do this");
    const adapter = await this.adapterFor(actor.organization_id);
    const manager = await adapter?.manager() ?? null;
    if (!adapter || !manager) {
      throw new ApiError(409, "STELLAR_NOT_CONFIGURED", "This server is not connected to a contract with a financial manager");
    }
    if (actor.wallet_address !== manager) {
      throw new ApiError(403, "WRONG_WALLET", "Sign in with the wallet the contract knows as the financial manager");
    }
    return { adapter, wallet: manager, organizationId: actor.organization_id };
  }
}
