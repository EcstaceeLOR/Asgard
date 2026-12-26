import type { Pool, PoolClient } from "pg";
import { ApiError } from "../api/errors.js";
import type { TestPayee, WorkspaceBuilder } from "../stellar/workspace-builder.js";

export type SetupState = "new" | "setting_up" | "failed" | "ready";

export interface WorkspaceStatus {
  name: string;
  state: SetupState;
  /** Null in the demo, which has its own money. */
  testMoney: { amount: bigint; timesLeft: number; payees: TestPayee[] } | null;
}

interface WorkspaceRow {
  id: string;
  name: string;
  is_demo: boolean;
  setup_state: SetupState;
  wallet_address: string | null;
  role: string;
}

const TEST_MONEY = 10_000n * 10_000_000n;
const TEST_MONEY_TIMES = 5;
/** Each workspace costs the server's wallet a little test XLM, so a script cannot open them without end. */
const NEW_WORKSPACES_PER_DAY = 150;

const CATEGORIES = [
  ["development", "Development", "Software development and engineering work"],
  ["design", "Design & Product", "Design, research, and product work"],
  ["operations", "Project Operations", "Approved project operating expenses"],
  ["payroll", "Payroll & Benefits", "Salaries, taxes, and employee benefits"],
] as const;

/** The contract that holds an organization's money. */
export async function contractOf(pool: Pool, organizationId: string): Promise<string | null> {
  const found = await pool.query<{ id: string | null }>(`
    SELECT soroban_contract_id AS id FROM treasury_accounts WHERE organization_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1
  `, [organizationId]);
  return found.rows[0]?.id ?? null;
}

/** Opens a workspace for a wallet: its own name, records, contract and test money. */
export class WorkspaceService {
  private readonly building = new Set<string>();
  private readonly paying = new Set<string>();
  private demoId: string | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly builder: WorkspaceBuilder | null,
    private readonly onSetupFailure: (error: unknown, organizationId: string) => void = () => undefined,
  ) {}

  async demoOrganization(): Promise<string> {
    this.demoId ??= (await this.pool.query<{ id: string }>("SELECT id FROM organizations WHERE is_demo")).rows[0]?.id ?? null;
    if (!this.demoId) throw new ApiError(409, "WORKSPACE_NOT_CONFIGURED", "There is no demo workspace");
    return this.demoId;
  }

  async organizationOf(actorId: string): Promise<string> {
    return (await this.load(this.pool, actorId)).id;
  }

  async status(actorId: string): Promise<WorkspaceStatus> {
    const workspace = await this.load(this.pool, actorId);
    // The server restarted in the middle of a setup, so carry on from where it stopped.
    if (workspace.setup_state === "setting_up") this.startBuilding(workspace);
    return this.describe(workspace);
  }

  /** Returns at once. The contract takes about half a minute, and `status` tells when it is ready. */
  async create(actorId: string, name: string): Promise<WorkspaceStatus> {
    if (name.length < 2) throw new ApiError(400, "INVALID_INPUT", "Use at least 2 letters for your company name");
    if (!this.builder) throw new ApiError(503, "STELLAR_NOT_CONFIGURED", "This server cannot open new workspaces right now");
    const client = await this.pool.connect();
    let workspace: WorkspaceRow;
    try {
      await client.query("BEGIN");
      workspace = await this.load(client, actorId, true);
      if (workspace.role !== "admin") throw new ApiError(403, "FORBIDDEN", "Only the financial manager can do this");
      if (workspace.setup_state === "new" || workspace.setup_state === "failed") {
        const today = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM organizations WHERE setup_started_at > now() - interval '1 day'");
        if ((today.rows[0]?.count ?? 0) >= NEW_WORKSPACES_PER_DAY) {
          throw new ApiError(429, "TOO_MANY_REQUESTS", "Many workspaces were opened today. Please try again tomorrow, or look around the demo.");
        }
        await client.query("UPDATE organizations SET name = $2, setup_state = 'setting_up', setup_started_at = now() WHERE id = $1", [workspace.id, name]);
        await this.addRecords(client, workspace.id, this.builder);
        workspace = { ...workspace, name, setup_state: "setting_up" };
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (workspace.setup_state === "setting_up") this.startBuilding(workspace);
    return this.describe(workspace);
  }

  /** Adds test USDC that no budget has claimed yet. */
  async addTestMoney(actorId: string): Promise<{ transactionHash: string; amount: bigint }> {
    const workspace = await this.load(this.pool, actorId);
    if (workspace.is_demo || workspace.role !== "admin") throw new ApiError(403, "FORBIDDEN", "Test money is for your own workspace");
    const contractId = await contractOf(this.pool, workspace.id);
    if (!this.builder || !contractId) throw new ApiError(409, "WORKSPACE_NOT_READY", "This workspace has not been set up yet");
    if (this.paying.has(workspace.id)) throw new ApiError(409, "ALREADY_RUNNING", "Your test money is already on its way");
    this.paying.add(workspace.id);
    try {
      if (await this.timesLeft(workspace.id) <= 0) throw new ApiError(409, "LIMIT_REACHED", "You have already added all the test money for this workspace");
      const transactionHash = await this.builder.addTestMoney(contractId, TEST_MONEY);
      await this.pool.query(`
        INSERT INTO audit_events (organization_id, entity_type, event_type, actor_user_id, source, payload)
        VALUES ($1, 'treasury', 'test_money_added', $2, 'stellar', $3::jsonb)
      `, [workspace.id, actorId, JSON.stringify({ transactionHash, amount: TEST_MONEY.toString() })]);
      return { transactionHash, amount: TEST_MONEY };
    } finally {
      this.paying.delete(workspace.id);
    }
  }

  private startBuilding({ id, wallet_address: wallet }: WorkspaceRow): void {
    if (this.building.has(id) || !this.builder || !wallet) return;
    this.building.add(id);
    void this.build(id, wallet, this.builder)
      .catch(async (error: unknown) => {
        this.onSetupFailure(error, id);
        await this.pool.query("UPDATE organizations SET setup_state = 'failed' WHERE id = $1", [id]).catch(() => undefined);
      })
      .finally(() => this.building.delete(id));
  }

  private async build(organizationId: string, wallet: string, builder: WorkspaceBuilder): Promise<void> {
    const ledger = await builder.build(organizationId, wallet);
    const contractId = builder.contractIdFor(organizationId);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE treasury_accounts SET status = 'active' WHERE organization_id = $1", [organizationId]);
      await client.query("UPDATE organizations SET setup_state = 'ready' WHERE id = $1", [organizationId]);
      await client.query(`
        INSERT INTO reconciliation_cursors (contract_id, next_ledger) VALUES ($1, $2) ON CONFLICT (contract_id) DO NOTHING
      `, [contractId, ledger]);
      await client.query(`
        INSERT INTO audit_events (organization_id, entity_type, event_type, actor_user_id, source, payload)
        SELECT $1, 'treasury', 'workspace_opened', id, 'stellar', $2::jsonb FROM users WHERE organization_id = $1 AND role = 'admin'
      `, [organizationId, JSON.stringify({ contractId })]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** Paused until the contract exists, so nothing can use the workspace early. */
  private async addRecords(client: PoolClient, organizationId: string, builder: WorkspaceBuilder): Promise<void> {
    const treasury = (await client.query<{ id: string }>(`
      INSERT INTO treasury_accounts (organization_id, name, network, soroban_contract_id, status)
      VALUES ($1, 'Main treasury', 'testnet', $2, 'paused')
      ON CONFLICT (organization_id, name) DO UPDATE SET updated_at = now()
      RETURNING id
    `, [organizationId, builder.contractIdFor(organizationId)])).rows[0];
    await client.query(`
      INSERT INTO assets (treasury_id, code, issuer, decimals, is_stablecoin, soroban_contract_id)
      VALUES ($1, $2, $3, $4, true, $5) ON CONFLICT (treasury_id, code, issuer) DO NOTHING
    `, [treasury?.id, builder.asset.code, builder.asset.issuer, builder.asset.decimals, builder.asset.contractId]);
    for (const [key, name, description] of CATEGORIES) {
      await client.query(`
        INSERT INTO expense_categories (treasury_id, key, name, description) VALUES ($1, $2, $3, $4) ON CONFLICT (treasury_id, key) DO NOTHING
      `, [treasury?.id, key, name, description]);
    }
  }

  private async describe(workspace: WorkspaceRow): Promise<WorkspaceStatus> {
    return {
      name: workspace.setup_state === "new" ? "" : workspace.name,
      state: workspace.setup_state,
      testMoney: workspace.is_demo || !this.builder
        ? null
        : { amount: TEST_MONEY, timesLeft: await this.timesLeft(workspace.id), payees: this.builder.testPayees },
    };
  }

  private async timesLeft(organizationId: string): Promise<number> {
    const used = await this.pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM audit_events WHERE organization_id = $1 AND event_type = 'test_money_added'", [organizationId],
    );
    return Math.max(0, TEST_MONEY_TIMES - (used.rows[0]?.count ?? 0));
  }

  private async load(db: Pool | PoolClient, actorId: string, lock = false): Promise<WorkspaceRow> {
    const found = await db.query<WorkspaceRow>(`
      SELECT o.id, o.name, o.is_demo, o.setup_state, u.wallet_address, u.role
      FROM users u JOIN organizations o ON o.id = u.organization_id WHERE u.id = $1 ${lock ? "FOR UPDATE OF o" : ""}
    `, [actorId]);
    const workspace = found.rows[0];
    if (!workspace) throw new ApiError(401, "UNAUTHENTICATED", "Connect your wallet to continue.");
    return workspace;
  }
}
