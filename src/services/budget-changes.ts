import type { Pool, PoolClient } from "pg";
import { StrKey } from "@stellar/stellar-sdk";
import { ApiError } from "../api/errors.js";
import { StellarExecutionError } from "../stellar/types.js";
import type { ManagerCall, SorobanSettlementAdapter } from "../stellar/types.js";

/** Changes to budgets and payees. The contract accepts them only with the manager's signature. */
export type BudgetChange =
  | { type: "set_backup_amount"; allocationId: string; amount: bigint; reason: string }
  | {
    type: "create_budget"; name: string; description: string | null; amount: bigint; backupAmount: bigint; maxPayment: bigint;
    categoryKeys: string[]; recipientIds: string[]; fromAllocationId: string | null;
  }
  | { type: "move_money"; fromAllocationId: string; toAllocationId: string; amount: bigint; reason: string }
  | { type: "remove_budget"; allocationId: string; toAllocationId: string | null }
  | { type: "set_payee"; name: string; address: string; allocationIds: string[] };

interface Budget {
  id: string;
  name: string;
  chainId: number;
  backupAmount: bigint;
  held: bigint;
  /** What is neither spent nor held, including the backup amount. */
  unused: bigint;
}

type Queryable = Pick<Pool | PoolClient, "query">;

const invalid = (message: string) => new ApiError(400, "INVALID_INPUT", message);

export class BudgetChangeService {
  constructor(private readonly pool: Pool) {}

  /** Checks the change and turns it into the contract call the manager will sign. */
  async plan(adapter: SorobanSettlementAdapter, organizationId: string, change: BudgetChange): Promise<ManagerCall> {
    if (change.type === "set_backup_amount") {
      const budget = await this.budget(this.pool, organizationId, change.allocationId);
      this.requireRoomForBackup(budget, change.amount);
      if (budget.backupAmount === change.amount) throw invalid("That is already the backup amount");
      return { method: "set_backup_amount", allocationId: budget.chainId, amount: change.amount };
    }

    if (change.type === "move_money") {
      const from = await this.budget(this.pool, organizationId, change.fromAllocationId);
      const to = await this.budget(this.pool, organizationId, change.toAllocationId);
      if (from.id === to.id) throw invalid("Choose two different budgets");
      this.requireSpare(from, change.amount);
      return { method: "move_budget_money", from: from.chainId, to: to.chainId, amount: change.amount };
    }

    if (change.type === "remove_budget") {
      const budget = await this.budget(this.pool, organizationId, change.allocationId);
      this.requireNothingHeld(budget);
      const to = change.toAllocationId ? await this.budget(this.pool, organizationId, change.toAllocationId) : null;
      if (to?.id === budget.id) throw invalid("Choose a different budget for the money");
      return { method: "remove_budget", allocationId: budget.chainId, to: to?.chainId ?? null };
    }

    if (change.type === "set_payee") {
      if (!StrKey.isValidEd25519PublicKey(change.address)) throw invalid("That is not a Stellar wallet address. It starts with G and has 56 characters.");
      const sameName = await this.pool.query(`
        SELECT 1 FROM recipients r JOIN treasury_accounts t ON t.id = r.treasury_id
        WHERE t.organization_id = $1 AND r.approved AND lower(r.display_name) = lower($2) AND r.stellar_address <> $3
      `, [organizationId, change.name, change.address]);
      if (sameName.rowCount) throw new ApiError(409, "NAME_TAKEN", "Another payee already has that name. Use a different one so payments cannot be mixed up.");
      const budgets = await Promise.all(change.allocationIds.map((id) => this.budget(this.pool, organizationId, id)));
      if (budgets.length && !await adapter.canReceive(change.address)) {
        throw new ApiError(409, "CANNOT_RECEIVE", "This wallet cannot receive USDC yet. Ask its owner to add USDC to their wallet first, then try again.");
      }
      return { method: "set_payee", recipient: change.address, allocationIds: budgets.map((item) => item.chainId) };
    }

    if (change.amount <= 0n) throw invalid("Enter how much money goes into this budget");
    if (change.backupAmount > change.amount) throw invalid("The backup amount cannot be more than the budget");
    if (change.maxPayment <= 0n || change.maxPayment > change.amount - change.backupAmount) {
      throw invalid("The largest payment cannot be more than the budget minus its backup amount");
    }
    if (!change.categoryKeys.length) throw invalid("Choose at least one type of spending");
    const taken = await this.pool.query(`
      SELECT 1 FROM allocations a JOIN treasury_accounts t ON t.id = a.treasury_id
      WHERE t.organization_id = $1 AND a.status <> 'archived' AND lower(a.name) = lower($2)
    `, [organizationId, change.name]);
    if (taken.rowCount) throw new ApiError(409, "NAME_TAKEN", "You already have a budget with that name");
    const known = await this.pool.query<{ key: string }>(`
      SELECT c.key FROM expense_categories c JOIN treasury_accounts t ON t.id = c.treasury_id
      WHERE t.organization_id = $1 AND c.key = ANY($2)
    `, [organizationId, change.categoryKeys]);
    if (known.rowCount !== change.categoryKeys.length) throw invalid("Choose types of spending from the list");
    const payees = await this.pool.query<{ stellar_address: string }>(`
      SELECT r.stellar_address FROM recipients r JOIN treasury_accounts t ON t.id = r.treasury_id
      WHERE t.organization_id = $1 AND r.approved AND r.id = ANY($2::uuid[])
    `, [organizationId, change.recipientIds]);
    if (payees.rowCount !== change.recipientIds.length) throw invalid("Choose payees from the list");

    let from: number | null = null;
    if (change.fromAllocationId) {
      const source = await this.budget(this.pool, organizationId, change.fromAllocationId);
      this.requireSpare(source, change.amount);
      from = source.chainId;
    } else if (change.amount > await adapter.unassignedAmount()) {
      throw new ApiError(409, "NOT_ENOUGH_LEFT", "There is not that much money outside your budgets. Take it from another budget, or add money first.");
    }
    return {
      method: "create_budget", allocationId: await adapter.nextBudgetNumber(), name: contractName(change.name),
      limit: change.amount, backupAmount: change.backupAmount, maxPayment: change.maxPayment,
      categories: change.categoryKeys, recipients: payees.rows.map((row) => row.stellar_address), from,
    };
  }

  /** Keeps the budgets locked until Stellar answers, so no payment is judged against old amounts. */
  async apply(
    adapter: SorobanSettlementAdapter, organizationId: string, actorId: string,
    change: BudgetChange, call: ManagerCall, signedXdr: string, expectedHash: string,
  ): Promise<string> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const budgets = await this.lock(client, organizationId, change);
      const transactionHash = await adapter.submitSigned(signedXdr, expectedHash).then((sent) => sent.transactionHash, async (error: unknown) => {
        // The reply can be lost after the change went through, so ask Stellar which it was.
        if (error instanceof StellarExecutionError && error.retryable && await adapter.confirmed(expectedHash)) return expectedHash;
        throw error;
      });
      const event = await this.record(client, organizationId, change, call, budgets);
      await client.query(`
        INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, actor_user_id, source, payload)
        VALUES ($1, $2, $3, $4, $5, 'stellar', $6::jsonb)
      `, [organizationId, change.type === "set_payee" ? "recipient" : "allocation", event.entityId, event.type, actorId,
        JSON.stringify({ transactionHash, ...event.details })]);
      await client.query("COMMIT");
      return transactionHash;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** Locks the budgets whose money changes and checks them again, now that nothing else can. */
  private async lock(client: PoolClient, organizationId: string, change: BudgetChange): Promise<Map<string, Budget>> {
    const ids = change.type === "set_backup_amount" ? [change.allocationId]
      : change.type === "move_money" ? [change.fromAllocationId, change.toAllocationId]
        : change.type === "remove_budget" ? [change.allocationId, ...(change.toAllocationId ? [change.toAllocationId] : [])]
        : change.type === "create_budget" && change.fromAllocationId ? [change.fromAllocationId] : [];
    const budgets = new Map<string, Budget>();
    // Always in the same order, so two changes cannot wait for each other.
    for (const id of [...ids].sort()) budgets.set(id, await this.budget(client, organizationId, id, true));
    if (change.type === "set_backup_amount") this.requireRoomForBackup(budgets.get(change.allocationId), change.amount);
    else if (change.type === "remove_budget") this.requireNothingHeld(budgets.get(change.allocationId));
    else if (change.type !== "set_payee" && change.fromAllocationId) this.requireSpare(budgets.get(change.fromAllocationId), change.amount);
    return budgets;
  }

  private async record(
    client: PoolClient, organizationId: string, change: BudgetChange, call: ManagerCall, budgets: Map<string, Budget>,
  ): Promise<{ type: string; entityId: string; details: Record<string, unknown> }> {
    if (change.type === "set_backup_amount") {
      await client.query("UPDATE allocations SET protected_reserve_floor = $2, updated_at = now() WHERE id = $1", [change.allocationId, change.amount.toString()]);
      return {
        type: "backup_amount_changed", entityId: change.allocationId,
        details: { reason: change.reason, previousAmount: budgets.get(change.allocationId)?.backupAmount.toString(), newAmount: change.amount.toString() },
      };
    }

    const addMoney = (id: string, amount: bigint) =>
      client.query("UPDATE allocations SET limit_amount = limit_amount + $2::numeric, updated_at = now() WHERE id = $1", [id, amount.toString()]);

    if (change.type === "move_money") {
      await addMoney(change.fromAllocationId, -change.amount);
      await addMoney(change.toAllocationId, change.amount);
      return {
        type: "budget_money_moved", entityId: change.toAllocationId,
        details: {
          amount: change.amount.toString(), reason: change.reason,
          from: budgets.get(change.fromAllocationId)?.name, to: budgets.get(change.toAllocationId)?.name,
        },
      };
    }

    if (change.type === "remove_budget") {
      const budget = budgets.get(change.allocationId);
      const left = budget?.unused ?? 0n;
      // Kept as archived, because its payments and history still point to it.
      await client.query(`
        UPDATE allocations SET limit_amount = spent_amount, protected_reserve_floor = 0, status = 'archived', updated_at = now() WHERE id = $1
      `, [change.allocationId]);
      if (change.toAllocationId) await addMoney(change.toAllocationId, left);
      await client.query("DELETE FROM agent_mandates WHERE allocation_id = $1", [change.allocationId]);
      return {
        type: "budget_removed", entityId: change.allocationId,
        details: { name: budget?.name, amount: left.toString(), to: change.toAllocationId ? budgets.get(change.toAllocationId)?.name : null },
      };
    }

    const treasuryId = (await client.query<{ id: string }>(
      "SELECT id FROM treasury_accounts WHERE organization_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1", [organizationId],
    )).rows[0]?.id;

    if (change.type === "set_payee") {
      const payee = (await client.query<{ id: string }>(`
        INSERT INTO recipients (treasury_id, display_name, stellar_address, approved) VALUES ($1, $2, $3, $4)
        ON CONFLICT (treasury_id, stellar_address) DO UPDATE
          SET display_name = EXCLUDED.display_name, approved = EXCLUDED.approved, updated_at = now()
        RETURNING id
      `, [treasuryId, change.name, change.address, change.allocationIds.length > 0])).rows[0];
      if (!payee) throw new Error("Payee was not saved");
      await client.query("DELETE FROM allocation_recipients WHERE recipient_id = $1", [payee.id]);
      await client.query(
        "INSERT INTO allocation_recipients (allocation_id, recipient_id) SELECT unnest($1::uuid[]), $2", [change.allocationIds, payee.id],
      );
      return {
        type: change.allocationIds.length ? "payee_saved" : "payee_removed", entityId: payee.id,
        details: { name: change.name, address: change.address, budgets: change.allocationIds.length },
      };
    }

    if (call.method !== "create_budget") throw new Error("The signed call does not match the change");
    if (change.fromAllocationId) await addMoney(change.fromAllocationId, -change.amount);
    const created = (await client.query<{ id: string }>(`
      INSERT INTO allocations (treasury_id, allocation_key, name, description, soroban_allocation_id, limit_amount, protected_reserve_floor)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
    `, [treasuryId, `${call.name}_${call.allocationId}`, change.name, change.description, call.allocationId, change.amount.toString(), change.backupAmount.toString()])).rows[0];
    if (!created) throw new Error("Budget was not saved");
    await client.query("INSERT INTO policy_configs (allocation_id, version, max_single_payment_amount) VALUES ($1, 1, $2)", [created.id, change.maxPayment.toString()]);
    await client.query(`
      INSERT INTO allocation_categories (allocation_id, category_id)
      SELECT $1, id FROM expense_categories WHERE treasury_id = $2 AND key = ANY($3)
    `, [created.id, treasuryId, change.categoryKeys]);
    await client.query("INSERT INTO allocation_recipients (allocation_id, recipient_id) SELECT $1, unnest($2::uuid[])", [created.id, change.recipientIds]);
    return {
      type: "budget_created", entityId: created.id,
      details: { name: change.name, amount: change.amount.toString(), from: change.fromAllocationId ? budgets.get(change.fromAllocationId)?.name : null },
    };
  }

  private async budget(db: Queryable, organizationId: string, id: string, lock = false): Promise<Budget> {
    const row = (await db.query<{ id: string; name: string; chain_id: number | null; floor: string; held: string; unused: string }>(`
      SELECT a.id, a.name, a.soroban_allocation_id AS chain_id, a.protected_reserve_floor::text AS floor, a.reserved_amount::text AS held,
             (a.limit_amount - a.reserved_amount - a.spent_amount)::text AS unused
      FROM allocations a JOIN treasury_accounts t ON t.id = a.treasury_id
      WHERE a.id = $1 AND t.organization_id = $2 AND a.status = 'active' ${lock ? "FOR UPDATE OF a" : ""}
    `, [id, organizationId])).rows[0];
    if (!row || row.chain_id === null) throw new ApiError(404, "NOT_FOUND", "Budget was not found on Stellar");
    return { id: row.id, name: row.name, chainId: row.chain_id, backupAmount: BigInt(row.floor), held: BigInt(row.held), unused: BigInt(row.unused) };
  }

  private requireRoomForBackup(budget: Budget | undefined, amount: bigint): void {
    if (!budget || amount > budget.unused) {
      throw new ApiError(409, "NOT_ENOUGH_LEFT", "The backup amount cannot be more than what is left in this budget");
    }
  }

  private requireNothingHeld(budget: Budget | undefined): void {
    if (!budget || budget.held > 0n) {
      throw new ApiError(409, "MONEY_HELD", "This budget is holding money for a payment. Finish or refuse that payment first.");
    }
  }

  private requireSpare(budget: Budget | undefined, amount: bigint): void {
    if (amount <= 0n) throw invalid("Enter an amount more than zero");
    if (!budget || amount > budget.unused - budget.backupAmount) {
      throw new ApiError(409, "NOT_ENOUGH_LEFT", `${budget?.name ?? "That budget"} does not have that much left to spend`);
    }
  }
}

/** Contract names allow only letters, digits and underscores, up to 32 characters. */
export function contractName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "budget";
}
