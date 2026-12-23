import { loadConfig } from "../config/env.js";
import { createDbPool } from "./client.js";
import { Keypair } from "@stellar/stellar-sdk";

const ids = {
  organization: "00000000-0000-4000-8000-000000000001",
  treasury: "00000000-0000-4000-8000-000000000002",
  asset: "00000000-0000-4000-8000-000000000003",
  alpha: "00000000-0000-4000-8000-000000000010",
  beta: "00000000-0000-4000-8000-000000000011",
  payroll: "00000000-0000-4000-8000-000000000012",
  development: "00000000-0000-4000-8000-000000000020",
  design: "00000000-0000-4000-8000-000000000021",
  operations: "00000000-0000-4000-8000-000000000022",
  payrollCategory: "00000000-0000-4000-8000-000000000023",
  requester: "00000000-0000-4000-8000-000000000030",
  approver: "00000000-0000-4000-8000-000000000031",
  admin: "00000000-0000-4000-8000-000000000032",
  devRecipient: "00000000-0000-4000-8000-000000000040",
  designRecipient: "00000000-0000-4000-8000-000000000041",
  cloudRecipient: "00000000-0000-4000-8000-000000000042",
};

const unit = 10_000_000n;
const amount = (whole: bigint): string => (whole * unit).toString();
const deterministicStellarPublicKey = (seedByte: number): string => (
  Keypair.fromRawEd25519Seed(Uint8Array.from({ length: 32 }, () => seedByte)).publicKey()
);

async function seed(): Promise<void> {
  const config = loadConfig();
  const pool = createDbPool(config.databaseUrl);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(`
      INSERT INTO organizations (id, name, slug)
      VALUES ($1, $2, $3)
      ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
    `, [ids.organization, "Asgard Workspace", "asgard-workspace"]);

    await client.query(`
      INSERT INTO treasury_accounts (
        id, organization_id, name, stellar_public_key, network, soroban_contract_id, status
      ) VALUES ($1, $2, $3, $4, $5, $6, 'active')
      ON CONFLICT (organization_id, name) DO UPDATE SET
        stellar_public_key = EXCLUDED.stellar_public_key,
        network = EXCLUDED.network,
        soroban_contract_id = COALESCE(EXCLUDED.soroban_contract_id, treasury_accounts.soroban_contract_id),
        status = EXCLUDED.status,
        updated_at = now()
    `, [
      ids.treasury,
      ids.organization,
      "Asgard Treasury",
      deterministicStellarPublicKey(1),
      config.stellarNetwork,
      null,
    ]);

    await client.query(`
      INSERT INTO assets (id, treasury_id, code, issuer, decimals, is_stablecoin, soroban_contract_id)
      VALUES ($1, $2, $3, $4, $5, true, $6)
      ON CONFLICT (treasury_id, code, issuer) DO UPDATE SET
        decimals = EXCLUDED.decimals,
        is_stablecoin = EXCLUDED.is_stablecoin,
        soroban_contract_id = COALESCE(EXCLUDED.soroban_contract_id, assets.soroban_contract_id)
    `, [ids.asset, ids.treasury, config.treasuryAsset.code, config.treasuryAsset.issuer, config.treasuryAsset.decimals, null]);

    await client.query(`
      INSERT INTO users (id, organization_id, email, display_name, role) VALUES
        ($1, $2, 'requester@novaworks.example', 'Product Team', 'requester'),
        ($3, $2, 'finance@novaworks.example', 'Tomi Nate', 'approver'),
        ($4, $2, 'admin@novaworks.example', 'Asgard Admin', 'admin')
      ON CONFLICT (organization_id, email) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        role = EXCLUDED.role
    `, [ids.requester, ids.organization, ids.approver, ids.admin]);

    await client.query(`
      INSERT INTO expense_categories (id, treasury_id, key, name, description) VALUES
        ($1, $5, 'development', 'Development', 'Software development and engineering work'),
        ($2, $5, 'design', 'Design & Product', 'Design, research, and product work'),
        ($3, $5, 'operations', 'Project Operations', 'Approved project operating expenses'),
        ($4, $5, 'payroll', 'Payroll & Benefits', 'Salaries, taxes, and employee benefits')
      ON CONFLICT (treasury_id, key) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description
    `, [ids.development, ids.design, ids.operations, ids.payrollCategory, ids.treasury]);

    await client.query(`
      INSERT INTO recipients (id, treasury_id, display_name, stellar_address, approved, metadata) VALUES
        ($1, $4, 'Dev Freelance', $5, true, '{"kind":"contractor"}'),
        ($2, $4, 'Pixel Hub', $6, true, '{"kind":"vendor"}'),
        ($3, $4, 'Cloud Stack', $7, true, '{"kind":"vendor"}')
      ON CONFLICT (id) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        stellar_address = EXCLUDED.stellar_address,
        approved = EXCLUDED.approved,
        metadata = EXCLUDED.metadata,
        updated_at = now()
    `, [
      ids.devRecipient,
      ids.designRecipient,
      ids.cloudRecipient,
      ids.treasury,
      deterministicStellarPublicKey(2),
      deterministicStellarPublicKey(3),
      deterministicStellarPublicKey(4),
    ]);

    await client.query(`
      INSERT INTO allocations (
        id, treasury_id, allocation_key, name, description, limit_amount,
        protected_reserve_floor, reserved_amount, spent_amount, status, soroban_allocation_id
      ) VALUES
        ($1, $4, 'alpha', 'Project Alpha', 'Arcadia Corp development budget', $5, 0, $6, $7, 'active', 1),
        ($2, $4, 'beta', 'Project Beta', 'Lumos Labs project budget', $8, 0, $9, $10, 'active', 2),
        ($3, $4, 'payroll', 'Payroll Reserve', 'Monthly salaries and benefits', $11, 0, 0, 0, 'active', 3)
      ON CONFLICT (treasury_id, allocation_key) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        limit_amount = EXCLUDED.limit_amount,
        protected_reserve_floor = EXCLUDED.protected_reserve_floor,
        reserved_amount = EXCLUDED.reserved_amount,
        spent_amount = EXCLUDED.spent_amount,
        status = EXCLUDED.status,
        soroban_allocation_id = EXCLUDED.soroban_allocation_id,
        updated_at = now()
    `, [
      ids.alpha,
      ids.beta,
      ids.payroll,
      ids.treasury,
      amount(20_000n),
      amount(3_500n),
      amount(4_000n),
      amount(15_000n),
      amount(2_000n),
      amount(8_800n),
      amount(12_000n),
    ]);

    await client.query(`
      INSERT INTO allocation_categories (allocation_id, category_id) VALUES
        ($1, $4), ($1, $5), ($1, $6),
        ($2, $4), ($2, $5), ($2, $6),
        ($3, $7)
      ON CONFLICT DO NOTHING
    `, [ids.alpha, ids.beta, ids.payroll, ids.development, ids.design, ids.operations, ids.payrollCategory]);

    await client.query(`
      INSERT INTO allocation_recipients (allocation_id, recipient_id) VALUES
        ($1, $4), ($1, $5), ($1, $6),
        ($2, $4), ($2, $5), ($2, $6),
        ($3, $4), ($3, $5), ($3, $6)
      ON CONFLICT DO NOTHING
    `, [ids.alpha, ids.beta, ids.payroll, ids.devRecipient, ids.designRecipient, ids.cloudRecipient]);

    await client.query(`
      INSERT INTO policy_configs (allocation_id, version, max_single_payment_amount, requires_approval, enforce_reserve_floor)
      VALUES
        ($1, 1, $4, true, true),
        ($2, 1, $5, true, true),
        ($3, 1, $6, true, true)
      ON CONFLICT (allocation_id, version) DO UPDATE SET
        max_single_payment_amount = EXCLUDED.max_single_payment_amount,
        requires_approval = EXCLUDED.requires_approval,
        enforce_reserve_floor = EXCLUDED.enforce_reserve_floor
    `, [ids.alpha, ids.beta, ids.payroll, amount(5_000n), amount(5_000n), amount(12_000n)]);

    await client.query(`
      INSERT INTO audit_events (organization_id, entity_type, entity_id, event_type, source, payload)
      VALUES ($1, 'treasury', $2, 'seeded', 'system', $3::jsonb)
    `, [ids.organization, ids.treasury, JSON.stringify({ version: "foundation-v1", deterministic: true })]);

    await client.query("COMMIT");
    console.log("Seeded Asgard treasury, allocations, policies, recipients, and users");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
