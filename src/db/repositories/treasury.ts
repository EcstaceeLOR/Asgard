import type { Pool } from "pg";
import type { Allocation, Asset, Treasury } from "../../domain/types.js";

export interface TreasuryOverview {
  treasury: Treasury;
  asset: Asset;
  allocations: Allocation[];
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
}
