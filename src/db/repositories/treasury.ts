import type { Pool } from "pg";
import { ApiError } from "../../api/errors.js";
import type { Allocation, Asset, Treasury } from "../../domain/types.js";

export interface TreasuryOverview {
  organizationName: string;
  treasury: Treasury;
  asset: Asset;
  allocations: Allocation[];
}

export interface WorkspaceSession {
  actorId: string;
  organizationId: string;
  organizationName: string;
  displayName: string;
  role: string;
  walletAddress: string;
  walletName: string | null;
  /** False until the workspace has a name and its own contract. */
  ready: boolean;
}

export interface OrganizationSummary {
  id: string;
  name: string;
}

export interface AllocationDetails {
  allocation: Allocation;
  policy: {
    version: number;
    maxSinglePaymentAmount: bigint;
    requiresApproval: boolean;
    enforceReserveFloor: boolean;
  } | null;
  categories: Array<{ key: string; name: string; description: string | null }>;
  recipients: Array<{ id: string; displayName: string; stellarAddress: string; approved: boolean }>;
}

/** Everything a budget can be built from. */
export interface Directory {
  payees: Array<{ id: string; displayName: string; stellarAddress: string; allocationIds: string[] }>;
  categories: Array<{ key: string; name: string; description: string | null }>;
}

export interface ActivityTransaction {
  id: string;
  requestKey: string;
  purpose: string;
  status: string;
  amount: bigint;
  allocationName: string | null;
  recipientName: string | null;
  transactionHash: string | null;
  occurredAt: Date;
}

export interface ActivityMonth {
  month: string;
  settledAmount: bigint;
  committedAmount: bigint;
}

export interface TreasuryActivity {
  transactions: ActivityTransaction[];
  months: ActivityMonth[];
}

interface TreasuryRow {
  id: string;
  organization_id: string;
  organization_name: string;
  name: string;
  network: "testnet" | "public";
  stellar_public_key: string | null;
  soroban_contract_id: string | null;
  status: "active" | "paused";
}

export interface WalletChallenge {
  challengeId: string;
  walletAddress: string;
  message: string;
  expiresAt: Date;
}

export interface AdminPolicy {
  adminWallet: string | undefined;
  firstWalletIsAdmin: boolean;
}

interface SessionRow {
  id: string;
  organization_id: string;
  organization_name: string;
  display_name: string;
  role: string;
  ready: boolean;
}

interface AssetRow {
  id: string;
  treasury_id: string;
  code: string;
  issuer: string | null;
  soroban_contract_id: string | null;
  decimals: number;
  is_stablecoin: boolean;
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

function mapTreasury(row: TreasuryRow): Treasury {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    network: row.network,
    publicKey: row.stellar_public_key,
    sorobanContractId: row.soroban_contract_id,
    status: row.status,
  };
}

function mapAsset(row: AssetRow): Asset {
  return {
    id: row.id,
    treasuryId: row.treasury_id,
    code: row.code,
    issuer: row.issuer,
    sorobanContractId: row.soroban_contract_id,
    decimals: row.decimals,
    isStablecoin: row.is_stablecoin,
  };
}

function mapAllocation(row: AllocationRow): Allocation {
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

export class TreasuryRepository {
  constructor(
    private readonly pool: Pool,
    private readonly adminPolicy: AdminPolicy = { adminWallet: undefined, firstWalletIsAdmin: false },
  ) {}

  async getOverview(organizationId: string): Promise<TreasuryOverview> {
    const treasuryResult = await this.pool.query<TreasuryRow>(`
      SELECT t.id, t.organization_id, o.name AS organization_name, t.name, t.network,
             t.stellar_public_key, t.soroban_contract_id, t.status
      FROM treasury_accounts t
      JOIN organizations o ON o.id = t.organization_id
      WHERE t.status = 'active' AND t.organization_id = $1
      ORDER BY t.created_at ASC
      LIMIT 1
    `, [organizationId]);
    const treasuryRow = treasuryResult.rows[0];
    if (!treasuryRow) throw new ApiError(409, "WORKSPACE_NOT_READY", "This workspace has not been set up yet");

    const [assetResult, allocationResult] = await Promise.all([
      this.pool.query<AssetRow>(`
        SELECT id, treasury_id, code, issuer, soroban_contract_id, decimals, is_stablecoin
        FROM assets
        WHERE treasury_id = $1
        ORDER BY is_stablecoin DESC, created_at ASC
        LIMIT 1
      `, [treasuryRow.id]),
      this.pool.query<AllocationRow>(`
        SELECT id, treasury_id, allocation_key, name, description, soroban_allocation_id,
               limit_amount::text, protected_reserve_floor::text,
               reserved_amount::text, spent_amount::text, status
        FROM allocations
        WHERE treasury_id = $1 AND status <> 'archived'
        ORDER BY created_at ASC
      `, [treasuryRow.id]),
    ]);

    const assetRow = assetResult.rows[0];
    if (!assetRow) throw new Error("No treasury asset has been configured");

    return {
      organizationName: treasuryRow.organization_name,
      treasury: mapTreasury(treasuryRow),
      asset: mapAsset(assetRow),
      allocations: allocationResult.rows.map(mapAllocation),
    };
  }

  async createWalletChallenge(challengeId: string, walletAddress: string, message: string, expiresAt: Date): Promise<WalletChallenge> {
    await this.pool.query(
      "INSERT INTO wallet_auth_challenges (id, wallet_address, message, expires_at) VALUES ($1, $2, $3, $4)",
      [challengeId, walletAddress, message, expiresAt],
    );
    return { challengeId, walletAddress, message, expiresAt };
  }

  async consumeWalletChallenge(challengeId: string, walletAddress: string): Promise<string | null> {
    const result = await this.pool.query<{ message: string }>(`
      UPDATE wallet_auth_challenges SET consumed_at = now()
      WHERE id = $1 AND wallet_address = $2 AND consumed_at IS NULL AND expires_at > now()
      RETURNING message
    `, [challengeId, walletAddress]);
    return result.rows[0]?.message ?? null;
  }

  /**
   * Signs a verified wallet in as the financial manager of its organization. The demo belongs to one
   * wallet. Any other wallet gets an organization of its own, so nobody signs in to the demo as a guest.
   */
  async connectWallet(walletAddress: string, walletName: string | null): Promise<WorkspaceSession> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('asgard-connect'))");
      const member = (await client.query<{ id: string; role: string; is_demo: boolean }>(`
        SELECT u.id, u.role, o.is_demo FROM users u JOIN organizations o ON o.id = u.organization_id WHERE u.wallet_address = $1
      `, [walletAddress])).rows[0];
      const demoAdmin = (await client.query<{ id: string; wallet_address: string | null }>(`
        SELECT u.id, u.wallet_address FROM users u JOIN organizations o ON o.id = u.organization_id WHERE o.is_demo AND u.role = 'admin'
      `)).rows[0];
      const ownsDemo = this.adminPolicy.adminWallet === walletAddress
        || (this.adminPolicy.firstWalletIsAdmin && !member && demoAdmin?.wallet_address === null);

      let userId = member?.id;
      if (ownsDemo && demoAdmin) {
        if (demoAdmin.id !== userId) {
          await client.query("UPDATE users SET wallet_address = NULL WHERE wallet_address = $1", [walletAddress]);
          await client.query("UPDATE users SET wallet_address = $2 WHERE id = $1", [demoAdmin.id, walletAddress]);
        }
        userId = demoAdmin.id;
      } else if (!member || (member.is_demo && member.role !== "admin")) {
        // Wallets that used to join the demo keep their past requests there, but not their way in.
        await client.query("UPDATE users SET wallet_address = NULL WHERE wallet_address = $1", [walletAddress]);
        const shortName = `${walletAddress.slice(0, 4)}…${walletAddress.slice(-4)}`;
        userId = (await client.query<{ id: string }>(`
          WITH created AS (
            INSERT INTO organizations (name, slug, setup_state) VALUES ('New workspace', 'workspace-' || gen_random_uuid(), 'new') RETURNING id
          )
          INSERT INTO users (organization_id, email, display_name, role, wallet_address)
          SELECT id, $1, $2, 'admin', $3 FROM created
          RETURNING id
        `, [`${walletAddress.toLowerCase()}@wallet.asgard`, `Wallet ${shortName}`, walletAddress])).rows[0]?.id;
      }
      const session = (await client.query<SessionRow>(`
        UPDATE users u SET wallet_name = COALESCE($2, u.wallet_name)
        FROM organizations o
        WHERE u.id = $1 AND o.id = u.organization_id
        RETURNING u.id, u.organization_id, o.name AS organization_name, u.display_name, u.role, o.setup_state = 'ready' AS ready
      `, [userId, walletName])).rows[0];
      if (!session) throw new ApiError(500, "INTERNAL_ERROR", "Wallet user could not be created");
      await client.query("COMMIT");
      return {
        actorId: session.id,
        organizationId: session.organization_id,
        organizationName: session.organization_name,
        displayName: session.display_name,
        role: session.role,
        walletAddress,
        walletName,
        ready: session.ready,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async renameOrganization(actorId: string, name: string): Promise<OrganizationSummary> {
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      throw new ApiError(400, "INVALID_INPUT", "name must be between 2 and 80 characters");
    }
    const actorResult = await this.pool.query<{ organization_id: string; role: string }>(
      "SELECT organization_id, role FROM users WHERE id = $1",
      [actorId],
    );
    const actor = actorResult.rows[0];
    if (!actor) throw new ApiError(401, "UNAUTHENTICATED", "A valid x-user-id actor is required");
    if (actor.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only the admin can rename the organization");
    }
    const updated = await this.pool.query<{ id: string; name: string }>(
      "UPDATE organizations SET name = $2 WHERE id = $1 RETURNING id, name",
      [actor.organization_id, trimmed],
    );
    const row = updated.rows[0];
    if (!row) throw new ApiError(404, "NOT_FOUND", "Organization was not found");
    return row;
  }

  async listAllocations(organizationId: string): Promise<Allocation[]> {
    const result = await this.pool.query<AllocationRow>(`
      SELECT id, treasury_id, allocation_key, name, description, soroban_allocation_id,
             limit_amount::text, protected_reserve_floor::text,
             reserved_amount::text, spent_amount::text, status
      FROM allocations
      WHERE status <> 'archived' AND treasury_id IN (SELECT id FROM treasury_accounts WHERE organization_id = $1)
      ORDER BY created_at ASC
    `, [organizationId]);
    return result.rows.map(mapAllocation);
  }

  async getAllocationDetails(organizationId: string, allocationId: string): Promise<AllocationDetails> {
    const allocationResult = await this.pool.query<AllocationRow>(`
      SELECT id, treasury_id, allocation_key, name, description, soroban_allocation_id,
             limit_amount::text, protected_reserve_floor::text,
             reserved_amount::text, spent_amount::text, status
      FROM allocations
      WHERE id = $1 AND treasury_id IN (SELECT id FROM treasury_accounts WHERE organization_id = $2)
    `, [allocationId, organizationId]);
    const allocationRow = allocationResult.rows[0];
    if (!allocationRow) throw new ApiError(404, "NOT_FOUND", "Allocation was not found");

    const [policyResult, categoriesResult, recipientsResult] = await Promise.all([
      this.pool.query<{
        version: number;
        max_single_payment_amount: string;
        requires_approval: boolean;
        enforce_reserve_floor: boolean;
      }>(`
        SELECT version, max_single_payment_amount::text, requires_approval, enforce_reserve_floor
        FROM policy_configs
        WHERE allocation_id = $1
        ORDER BY effective_from DESC, version DESC
        LIMIT 1
      `, [allocationId]),
      this.pool.query<{ key: string; name: string; description: string | null }>(`
        SELECT c.key, c.name, c.description
        FROM allocation_categories ac
        JOIN expense_categories c ON c.id = ac.category_id
        WHERE ac.allocation_id = $1
        ORDER BY c.name ASC
      `, [allocationId]),
      this.pool.query<{ id: string; display_name: string; stellar_address: string; approved: boolean }>(`
        SELECT r.id, r.display_name, r.stellar_address, r.approved
        FROM allocation_recipients ar
        JOIN recipients r ON r.id = ar.recipient_id
        WHERE ar.allocation_id = $1
        ORDER BY r.display_name ASC
      `, [allocationId]),
    ]);

    const policy = policyResult.rows[0];
    return {
      allocation: mapAllocation(allocationRow),
      policy: policy ? {
        version: policy.version,
        maxSinglePaymentAmount: BigInt(policy.max_single_payment_amount),
        requiresApproval: policy.requires_approval,
        enforceReserveFloor: policy.enforce_reserve_floor,
      } : null,
      categories: categoriesResult.rows,
      recipients: recipientsResult.rows.map((row) => ({
        id: row.id,
        displayName: row.display_name,
        stellarAddress: row.stellar_address,
        approved: row.approved,
      })),
    };
  }

  async getDirectory(organizationId: string): Promise<Directory> {
    const [payees, categories] = await Promise.all([
      this.pool.query<{ id: string; displayName: string; stellarAddress: string; allocationIds: string[] }>(`
        SELECT r.id, r.display_name AS "displayName", r.stellar_address AS "stellarAddress",
               COALESCE(array_agg(a.id::text ORDER BY a.created_at) FILTER (WHERE a.id IS NOT NULL), '{}') AS "allocationIds"
        FROM recipients r
        LEFT JOIN allocation_recipients ar ON ar.recipient_id = r.id
        LEFT JOIN allocations a ON a.id = ar.allocation_id AND a.status <> 'archived'
        WHERE r.approved AND r.treasury_id IN (SELECT id FROM treasury_accounts WHERE organization_id = $1)
        GROUP BY r.id
        ORDER BY r.display_name
      `, [organizationId]),
      this.pool.query<Directory["categories"][number]>(`
        SELECT key, name, description FROM expense_categories
        WHERE treasury_id IN (SELECT id FROM treasury_accounts WHERE organization_id = $1) ORDER BY name
      `, [organizationId]),
    ]);
    return { payees: payees.rows, categories: categories.rows };
  }

  async getActivity(organizationId: string): Promise<TreasuryActivity> {
    const [transactionsResult, monthsResult] = await Promise.all([
      this.pool.query<{
        id: string;
        request_key: string;
        purpose: string;
        status: string;
        amount: string;
        allocation_name: string | null;
        recipient_name: string | null;
        transaction_hash: string | null;
        occurred_at: Date;
      }>(`
        SELECT p.id, p.request_key, p.purpose, p.status, p.amount::text,
               a.name AS allocation_name, r.display_name AS recipient_name,
               s.stellar_transaction_hash AS transaction_hash,
               COALESCE(s.confirmed_at, s.submitted_at, p.updated_at, p.created_at) AS occurred_at
        FROM payment_requests p
        LEFT JOIN allocations a ON a.id = p.allocation_id
        JOIN recipients r ON r.id = p.recipient_id
        LEFT JOIN settlements s ON s.payment_request_id = p.id
        WHERE p.treasury_id IN (SELECT id FROM treasury_accounts WHERE organization_id = $1)
        ORDER BY occurred_at DESC
        LIMIT 20
      `, [organizationId]),
      this.pool.query<{ month: string; settled_amount: string; committed_amount: string }>(`
        WITH months AS (
          SELECT generate_series(
            date_trunc('month', now()) - interval '5 months',
            date_trunc('month', now()),
            interval '1 month'
          ) AS month
        )
        SELECT to_char(m.month, 'Mon') AS month,
          COALESCE(SUM(CASE WHEN p.status = 'settled' THEN p.amount ELSE 0 END), 0)::text AS settled_amount,
          COALESCE(SUM(CASE WHEN p.status IN ('approved', 'reserved', 'settling') THEN p.amount ELSE 0 END), 0)::text AS committed_amount
        FROM months m
        LEFT JOIN payment_requests p
          ON p.treasury_id IN (SELECT id FROM treasury_accounts WHERE organization_id = $1)
          AND p.created_at >= m.month AND p.created_at < m.month + interval '1 month'
          -- Moving the treasury to its own account is not spending.
          AND NOT EXISTS (
            SELECT 1 FROM recipients r JOIN treasury_accounts t ON t.id = r.treasury_id
            WHERE r.id = p.recipient_id AND r.stellar_address = t.stellar_public_key
          )
        GROUP BY m.month
        ORDER BY m.month ASC
      `, [organizationId]),
    ]);
    return {
      transactions: transactionsResult.rows.map((row) => ({
        id: row.id,
        requestKey: row.request_key,
        purpose: row.purpose,
        status: row.status,
        amount: BigInt(row.amount),
        allocationName: row.allocation_name,
        recipientName: row.recipient_name,
        transactionHash: row.transaction_hash,
        occurredAt: row.occurred_at,
      })),
      months: monthsResult.rows.map((row) => ({
        month: row.month,
        settledAmount: BigInt(row.settled_amount),
        committedAmount: BigInt(row.committed_amount),
      })),
    };
  }
}
