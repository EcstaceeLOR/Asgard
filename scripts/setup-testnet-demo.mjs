// Prepares the seeded demo on Stellar Testnet. Safe to run more than once.
//   1. Lets every demo payee hold the treasury asset (a Stellar trustline).
//   2. Matches the contract's payroll budget to the seeded database.
// Demo payee keys are derived from public seeds, so never send them anything of value.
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
const unit = 10_000_000n;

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
const payroll = { id: 3, limit: 12_000n * unit };

const allocation = (await client.get_allocation({ allocation_id: payroll.id })).result.unwrap();
if (allocation.protected_reserve_floor !== 0n || allocation.limit !== payroll.limit) {
  const sent = await (await client.configure_allocation({
    caller, allocation_id: payroll.id, name: "payroll", limit: payroll.limit, protected_reserve_floor: 0n, active: true,
  })).signAndSend();
  sent.result.unwrap();
  console.log(`Payroll budget updated ${sent.sendTransactionResponse?.hash}`);
}
const policy = (await client.get_policy({ allocation_id: payroll.id })).result.unwrap();
if (policy.max_single_payment !== payroll.limit) {
  const sent = await (await client.set_payment_limit({ caller, allocation_id: payroll.id, max_single_payment: payroll.limit })).signAndSend();
  sent.result.unwrap();
  console.log(`Payroll payment limit updated ${sent.sendTransactionResponse?.hash}`);
}
console.log("Testnet demo is ready");
