import type { Pool } from "pg";
import { ApiError } from "../api/errors.js";
import type { Directory, PaymentDraft } from "../domain/instruction.js";
import type { AllocationSelection } from "../domain/types.js";
import type { ContractSource, SorobanSettlementAdapter } from "../stellar/types.js";
import type { InstructionReader, Remaining } from "./ai-reader.js";
import type { MandateScope } from "./manager-actions.js";
import type { PaymentRequestMutationResult, PaymentRequestService } from "./payment-requests.js";
import type { SettlementService } from "./settlement.js";
import { contractOf } from "./workspaces.js";

export interface AgentPaymentResult {
  paymentRequestId: string;
  recipient: string;
  amount: bigint;
  category: string;
  budget: string | null;
  purpose: string;
  outcome: "paid" | "needs_approval" | "refused" | "unconfirmed";
  explanation: string;
  selection: AllocationSelection | null;
  explorerUrl: string | null;
}

export type AgentReply =
  | { kind: "question"; question: string; restart: boolean; about?: string; reader: "model" | "built_in" }
  | { kind: "result"; payments: AgentPaymentResult[]; reader: "model" | "built_in"; remaining?: Remaining };

export interface AgentLimit {
  allocationId: string;
  scope: MandateScope;
  maxPayment: bigint;
  totalLimit: bigint;
  spent: bigint;
  expiresAt: Date;
  active: boolean;
  transactionHash: string;
}

interface Workspace {
  organizationId: string;
  role: string;
  treasuryId: string;
  assetId: string;
  directory: Directory;
}

const MAX_MESSAGES = 6;
const MAX_LENGTH = 600;
const PER_MINUTE = 10;

/**
 * Carries out written payment instructions. The reader only extracts details. Choosing a budget,
 * checking the rules and holding the money use the same code as the request form, and the agent
 * pays only inside a limit the financial manager signed on Soroban.
 */
export class AgentService {
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly pool: Pool,
    private readonly reader: InstructionReader,
    private readonly payments: PaymentRequestService,
    private readonly settlements: SettlementService,
    private readonly contracts: ContractSource,
  ) {}

  async status(organizationId: string): Promise<{ reader: "model" | "built_in"; walletSigning: boolean; limits: AgentLimit[] }> {
    const adapter = this.contracts(await contractOf(this.pool, organizationId));
    const manager = await adapter?.manager().catch(() => null) ?? null;
    return { reader: this.reader.mode, walletSigning: manager !== null, limits: adapter && manager ? await this.limits(adapter, organizationId) : [] };
  }

  /** `only` lists the payees still waiting, when the other payments in the message were already carried out. */
  async instruct(actorId: string, instructionId: string, messages: readonly string[], only: readonly string[] | null = null): Promise<AgentReply> {
    if (messages.length === 0 || messages.length > MAX_MESSAGES || messages.join("").length > MAX_LENGTH) {
      throw new ApiError(400, "INVALID_INPUT", `Please keep the instruction under ${MAX_LENGTH} characters`);
    }
    const workspace = await this.loadWorkspace(actorId);
    this.limitRate(actorId);
    const { reading, reader, remaining } = await this.reader.read(messages, workspace.directory);
    if (reading.kind === "question") return { ...reading, reader };
    if (only && (reading.payments.length > only.length || !reading.payments.every((item) => only.includes(item.recipientId)))) {
      const names = workspace.directory.recipients.filter((item) => only.includes(item.id)).map((item) => item.name).join(" and ");
      return {
        kind: "question", restart: true, reader,
        question: `I already handled the other payment in that message, so I stopped to avoid paying twice. Please send only the payment to ${names}.`,
      };
    }

    const payments: AgentPaymentResult[] = [];
    // One at a time, so each payment sees the holds placed by the one before it.
    for (const [index, draft] of reading.payments.entries()) {
      payments.push(await this.carryOut(actorId, workspace, draft, `agent-${instructionId}-${index}`, messages, reader));
    }
    return { kind: "result", payments, reader, ...(remaining ? { remaining } : {}) };
  }

  private async carryOut(
    actorId: string, workspace: Workspace, draft: PaymentDraft, key: string, messages: readonly string[], reader: string,
  ): Promise<AgentPaymentResult> {
    const { directory } = workspace;
    const created = await this.payments.create(actorId, {
      requestKey: key, idempotencyKey: key, treasuryId: workspace.treasuryId, assetId: workspace.assetId, allocationId: null,
      recipientId: draft.recipientId, amount: draft.amount, purpose: draft.purpose, categoryKey: draft.categoryKey, expiresAt: null,
    });
    const { paymentRequest, evaluation } = created;
    if (!created.idempotent) {
      await this.audit(workspace.organizationId, paymentRequest.id, actorId, "agent_instruction_read", { instruction: messages, reader });
    }
    const base = {
      paymentRequestId: paymentRequest.id,
      recipient: directory.recipients.find((item) => item.id === draft.recipientId)?.name ?? "",
      amount: draft.amount,
      category: directory.categories.find((item) => item.key === draft.categoryKey)?.name ?? draft.categoryKey,
      budget: directory.budgets.find((item) => item.id === paymentRequest.allocationId)?.name ?? null,
      purpose: draft.purpose,
      selection: evaluation?.selection ?? null,
      explorerUrl: null,
    };
    if (evaluation?.outcome !== "pass") {
      const failed = evaluation?.checks.filter((check) => check.status !== "pass").map((check) => check.message) ?? [];
      return { ...base, outcome: "refused", explanation: failed.join(" ") || "No budget can fund this payment." };
    }
    return { ...base, ...await this.payWithinLimit(actorId, workspace, created) };
  }

  private async payWithinLimit(
    actorId: string, workspace: Workspace, created: PaymentRequestMutationResult,
  ): Promise<Pick<AgentPaymentResult, "outcome" | "explanation" | "explorerUrl">> {
    const { paymentRequest } = created;
    const budget = workspace.directory.budgets.find((item) => item.id === paymentRequest.allocationId)?.name ?? "this budget";
    const waiting = (reason: string) => ({
      outcome: "needs_approval" as const, explanation: `${reason} The money is on hold until the financial manager decides.`, explorerUrl: null,
    });
    const existing = await this.settlements.get(actorId, paymentRequest.id);
    if (!existing) {
      const adapter = this.contracts(await contractOf(this.pool, workspace.organizationId));
      if (!adapter || !await adapter.manager().catch(() => null)) return waiting("The agent has no signed spending limit.");
      const limit = (await this.limits(adapter, workspace.organizationId)).find((item) => item.allocationId === paymentRequest.allocationId);
      if (!limit) return waiting(`The agent has no signed spending limit for ${budget}.`);
      if (!limit.active) return waiting(`The agent's spending limit for ${budget} has ended or is used up.`);
      if (limit.scope === "manager" && workspace.role !== "admin") {
        return waiting("The agent's spending limit covers only the financial manager's own instructions.");
      }
      if (paymentRequest.amount > limit.maxPayment) return waiting("This is above the agent's limit for one payment.");
      if (paymentRequest.amount > limit.totalLimit - limit.spent) return waiting(`This is more than the agent has left to spend from ${budget}.`);
      if (!await this.settlements.payUnderMandate(paymentRequest.id)) return waiting("The contract did not let the agent make this payment.");
    }
    const settlement = existing ?? await this.settlements.get(actorId, paymentRequest.id);
    if (settlement?.status === "confirmed") {
      return { outcome: "paid", explanation: "Paid within the limit the financial manager signed.", explorerUrl: settlement.explorerUrl };
    }
    return { outcome: "unconfirmed", explanation: "The payment was sent, but Stellar has not confirmed it yet. Check History in a minute.", explorerUrl: settlement?.explorerUrl ?? null };
  }

  /** Amounts come from the contract on every read, so this can never show a limit it would not honour. */
  private async limits(adapter: SorobanSettlementAdapter, organizationId: string): Promise<AgentLimit[]> {
    const rows = await this.pool.query<{ allocation_id: string; soroban_allocation_id: number; scope: MandateScope; transaction_hash: string }>(`
      SELECT m.allocation_id, a.soroban_allocation_id, m.scope, m.transaction_hash
      FROM agent_mandates m JOIN allocations a ON a.id = m.allocation_id JOIN treasury_accounts t ON t.id = a.treasury_id
      WHERE t.organization_id = $1 AND a.soroban_allocation_id IS NOT NULL ORDER BY a.name
    `, [organizationId]);
    const limits = await Promise.all(rows.rows.map(async (row): Promise<AgentLimit | null> => {
      const mandate = await adapter.mandate(row.soroban_allocation_id);
      if (!mandate || mandate.agent !== adapter.signerPublicKey()) return null;
      const expiresAt = new Date(Number(mandate.expiresAt) * 1000);
      return {
        allocationId: row.allocation_id, scope: row.scope, transactionHash: row.transaction_hash,
        maxPayment: mandate.maxPayment, totalLimit: mandate.totalLimit, spent: mandate.spent, expiresAt,
        active: expiresAt.getTime() > Date.now() && mandate.spent < mandate.totalLimit,
      };
    }));
    return limits.filter((item): item is AgentLimit => item !== null);
  }

  private async loadWorkspace(actorId: string): Promise<Workspace> {
    const found = await this.pool.query<{ organization_id: string; role: string; treasury_id: string; asset_id: string; code: string; decimals: number }>(`
      SELECT u.organization_id, u.role, t.id AS treasury_id, s.id AS asset_id, s.code, s.decimals
      FROM users u
      JOIN treasury_accounts t ON t.organization_id = u.organization_id AND t.status = 'active'
      JOIN assets s ON s.treasury_id = t.id
      WHERE u.id = $1 ORDER BY t.created_at, s.is_stablecoin DESC, s.created_at LIMIT 1
    `, [actorId]);
    const row = found.rows[0];
    if (!row) throw new ApiError(401, "UNAUTHENTICATED", "Connect your wallet to continue.");
    const [recipients, categories, budgets] = await Promise.all([
      this.pool.query<{ id: string; name: string }>("SELECT id, display_name AS name FROM recipients WHERE treasury_id = $1 AND approved ORDER BY display_name", [row.treasury_id]),
      this.pool.query<{ key: string; name: string }>("SELECT key, name FROM expense_categories WHERE treasury_id = $1 ORDER BY key", [row.treasury_id]),
      this.pool.query<{ id: string; name: string }>("SELECT id, name FROM allocations WHERE treasury_id = $1 AND status = 'active' ORDER BY name", [row.treasury_id]),
    ]);
    return {
      organizationId: row.organization_id, role: row.role, treasuryId: row.treasury_id, assetId: row.asset_id,
      directory: { assetCode: row.code, assetDecimals: row.decimals, recipients: recipients.rows, categories: categories.rows, budgets: budgets.rows },
    };
  }

  private limitRate(actorId: string): void {
    const since = Date.now() - 60_000;
    const times = (this.recent.get(actorId) ?? []).filter((time) => time > since);
    if (times.length >= PER_MINUTE) throw new ApiError(429, "TOO_MANY_REQUESTS", "Please wait a minute before sending more instructions.");
    this.recent.set(actorId, [...times, Date.now()]);
  }

  private async audit(organizationId: string, paymentRequestId: string, actorId: string, type: string, payload: unknown): Promise<void> {
    await this.pool.query(`
      INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, actor_user_id, source, payload)
      VALUES ($1, 'payment_request', $2, $3, $4, 'api', $5::jsonb)
    `, [organizationId, paymentRequestId, type, actorId, JSON.stringify(payload)]);
  }
}
