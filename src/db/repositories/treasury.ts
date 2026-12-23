import type { Pool } from "pg";
import { ApiError } from "../../api/errors.js";
import type { Allocation, Asset, Treasury } from "../../domain/types.js";

export interface TreasuryOverview {
  treasury: Treasury;
  asset: Asset;
  allocations: Allocation[];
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

export interface WalletSession {
  actorId: string;
  organizationId: string;
  displayName: string;
  role: "requester" | "approver" | "admin";
  walletAddress: string;
}

export interface WalletChallenge {
  challengeId: string;
  walletAddress: string;
  message: string;
  expiresAt: Date;
}

interface TreasuryRow {
  id: string;
  organization_id: string;
  name: string;
  network: "testnet" | "public";
  stellar_public_key: string | null;
  soroban_contract_id: string | null;
  status: "active" | "paused";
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
  constructor(private readonly pool: Pool) {}

  async createWalletChallenge(challengeId: string, walletAddress: string, message: string, expiresAt: Date): Promise<WalletChallenge> {
    const result = await this.pool.query<{ id: string; wallet_address: string; message: string; expires_at: Date }>(`
      INSERT INTO wallet_auth_challenges (id, wallet_address, message, expires_at)
      VALUES ($1, $2, $3, $4)
      RETURNING id, wallet_address, message, expires_at
    `, [challengeId, walletAddress, message, expiresAt]);
    const challenge = result.rows[0];
    if (!challenge) throw new Error("Could not create wallet challenge");
    return { challengeId: challenge.id, walletAddress: challenge.wallet_address, message: challenge.message, expiresAt: challenge.expires_at };
  }

  async consumeWalletChallenge(challengeId: string, walletAddress: string): Promise<string | null> {
    const result = await this.pool.query<{ message: string }>(`
      UPDATE wallet_auth_challenges
      SET consumed_at = now()
      WHERE id = $1 AND wallet_address = $2 AND consumed_at IS NULL AND expires_at > now()
      RETURNING message
    `, [challengeId, walletAddress]);
    return result.rows[0]?.message ?? null;
  }

  async getWalletChallenge(challengeId: string, walletAddress: string): Promise<string | null> {
    const result = await this.pool.query<{ message: string }>(`
      SELECT message FROM wallet_auth_challenges
      WHERE id = $1 AND wallet_address = $2 AND consumed_at IS NULL AND expires_at > now()
    `, [challengeId, walletAddress]);
    return result.rows[0]?.message ?? null;
  }

  async connectWallet(walletAddress: string): Promise<WalletSession> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const treasury = await client.query<{ organization_id: string }>(`
        SELECT organization_id
        FROM treasury_accounts
        WHERE status = 'active'
        ORDER BY created_at ASC
        LIMIT 1
      `);
      const organizationId = treasury.rows[0]?.organization_id;
      if (!organizationId) throw new Error("No active treasury has been configured");

      const existing = await client.query<{ id: string; organization_id: string; display_name: string; role: "requester" | "approver" | "admin" }>(`
        SELECT id, organization_id, display_name, role
        FROM users
        WHERE wallet_address = $1
        LIMIT 1
      `, [walletAddress]);
      const displayName = `Wallet · ${walletAddress.slice(0, 4)}…${walletAddress.slice(-4)}`;
      const user = existing.rows[0] || (await client.query<{ id: string; organization_id: string; display_name: string; role: "requester" }>(`
      INSERT INTO users (organization_id, email, display_name, role, wallet_address)
        VALUES ($1, $2, $3, 'requester', $4)
        RETURNING id, organization_id, display_name, role
      `, [organizationId, `${walletAddress.toLowerCase()}@wallet.asgard`, displayName, walletAddress])).rows[0];
      if (!user) throw new Error("Could not create wallet session");
      await client.query("COMMIT");
      return { actorId: user.id, organizationId: user.organization_id, displayName: user.display_name, role: user.role, walletAddress };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getOverview(): Promise<TreasuryOverview> {
    const treasuryResult = await this.pool.query<TreasuryRow>(`
      SELECT id, organization_id, name, network, stellar_public_key, soroban_contract_id, status
      FROM treasury_accounts
      WHERE status = 'active'
      ORDER BY created_at ASC
      LIMIT 1
    `);
    const treasuryRow = treasuryResult.rows[0];
    if (!treasuryRow) throw new Error("No active treasury has been configured");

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
      treasury: mapTreasury(treasuryRow),
      asset: mapAsset(assetRow),
      allocations: allocationResult.rows.map(mapAllocation),
    };
  }

  async listAllocations(): Promise<Allocation[]> {
    const result = await this.pool.query<AllocationRow>(`
      SELECT id, treasury_id, allocation_key, name, description, soroban_allocation_id,
             limit_amount::text, protected_reserve_floor::text,
             reserved_amount::text, spent_amount::text, status
      FROM allocations
      WHERE status <> 'archived'
      ORDER BY created_at ASC
    `);
    return result.rows.map(mapAllocation);
  }

  async getAllocationDetails(allocationId: string): Promise<AllocationDetails> {
    const allocationResult = await this.pool.query<AllocationRow>(`
      SELECT id, treasury_id, allocation_key, name, description, soroban_allocation_id,
             limit_amount::text, protected_reserve_floor::text,
             reserved_amount::text, spent_amount::text, status
      FROM allocations
      WHERE id = $1
    `, [allocationId]);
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

  async getActivity(): Promise<TreasuryActivity> {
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
        ORDER BY occurred_at DESC
        LIMIT 20
      `),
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
          ON p.created_at >= m.month AND p.created_at < m.month + interval '1 month'
        GROUP BY m.month
        ORDER BY m.month ASC
      `),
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
