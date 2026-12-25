// Prepares the seeded demo on Stellar Testnet. Safe to run more than once.
//   1. Lets every demo payee hold the treasury asset (a Stellar trustline).
//   2. Matches the contract's budget limits and backup amounts to the database.
// Demo payee keys are derived from public seeds, so never send them anything of value.
import pg from "pg";
import "dotenv/config";
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder, contract } from "@stellar/stellar-sdk";

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
};
if ((process.env.STELLAR_NETWORK || "testnet") !== "testnet") throw new Error("This script only runs on Stellar Testnet");

const horizon = new Horizon.Server(required("STELLAR_HORIZON_URL"));
const asset = new Asset(required("TREASURY_ASSET_CODE"), required("TREASURY_ASSET_ISSUER"));
const signer = Keypair.fromSecret(required("STELLAR_SIGNER_SECRET"));
const payees = { "Dev Freelance": 2, "Pixel Hub": 3, "Cloud Stack": 4 };

async function loadOrCreate(publicKey) {
  try {
    return await horizon.loadAccount(publicKey);
  } catch (error) {
    if (error?.response?.status !== 404) throw error;
    const funded = await fetch(`https://friendbot.stellar.org?addr=${publicKey}`);
    if (!funded.ok) throw new Error(`Friendbot could not fund ${publicKey}`);
    return horizon.loadAccount(publicKey);
  }
}

for (const [name, seed] of Object.entries(payees)) {
  const keypair = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(seed));
  const account = await loadOrCreate(keypair.publicKey());
  if (account.balances.some((item) => item.asset_code === asset.code && item.asset_issuer === asset.issuer)) {
    console.log(`${name}: can already receive ${asset.code}`);
    continue;
  }
  const transaction = new TransactionBuilder(account, { fee: "100000", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset }))
    .setTimeout(60)
    .build();
  transaction.sign(keypair);
  console.log(`${name}: trustline added ${(await horizon.submitTransaction(transaction)).hash}`);
}

const client = await contract.Client.from({
  contractId: required("SOROBAN_CONTRACT_ID"),
  rpcUrl: required("SOROBAN_RPC_URL"),
  networkPassphrase: Networks.TESTNET,
  publicKey: signer.publicKey(),
  signTransaction: contract.basicNodeSigner(signer, Networks.TESTNET).signTransaction,
});
const caller = signer.publicKey();
// The database says what each budget should be; the contract keeps its own copy.
const pool = new pg.Pool({ connectionString: required("DATABASE_URL") });
const { rows: budgets } = await pool.query(`
  SELECT a.soroban_allocation_id AS id, a.allocation_key AS name, a.limit_amount::text AS "limit", a.protected_reserve_floor::text AS floor,
    (SELECT p.max_single_payment_amount::text FROM policy_configs p WHERE p.allocation_id = a.id
      ORDER BY p.effective_from DESC, p.version DESC LIMIT 1) AS max
  FROM allocations a WHERE a.status = 'active' AND a.soroban_allocation_id IS NOT NULL ORDER BY a.soroban_allocation_id
`);
await pool.end();
for (const { id, name, ...amounts } of budgets) {
  const [limit, floor, max] = [amounts.limit, amounts.floor, amounts.max].map(BigInt);
  const allocation = (await client.get_allocation({ allocation_id: id })).result.unwrap();
  if (allocation.name !== name) throw new Error(`Budget ${id} is ${name} in the database but ${allocation.name} on the contract`);
  if (allocation.protected_reserve_floor !== floor || allocation.limit !== limit) {
    const sent = await (await client.configure_allocation({
      caller, allocation_id: id, name, limit, protected_reserve_floor: floor, active: true,
    })).signAndSend();
    sent.result.unwrap();
    console.log(`${name}: limit and backup amount updated ${sent.sendTransactionResponse?.hash}`);
  }
  const policy = (await client.get_policy({ allocation_id: id })).result.unwrap();
  if (policy.max_single_payment !== max) {
    const sent = await (await client.set_payment_limit({ caller, allocation_id: id, max_single_payment: max })).signAndSend();
    sent.result.unwrap();
    console.log(`${name}: largest payment updated ${sent.sendTransactionResponse?.hash}`);
  }
}
console.log("Testnet demo is ready");
