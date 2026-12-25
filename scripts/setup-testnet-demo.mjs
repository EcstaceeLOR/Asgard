// Prepares the seeded demo on Stellar Testnet. Safe to run more than once.
// Lets every demo payee hold the treasury asset (a Stellar trustline).
// Demo payee keys are derived from public seeds, so never send them anything of value.
import "dotenv/config";
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
};
if ((process.env.STELLAR_NETWORK || "testnet") !== "testnet") throw new Error("This script only runs on Stellar Testnet");

const horizon = new Horizon.Server(required("STELLAR_HORIZON_URL"));
const asset = new Asset(required("TREASURY_ASSET_CODE"), required("TREASURY_ASSET_ISSUER"));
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

console.log("Testnet demo is ready");
