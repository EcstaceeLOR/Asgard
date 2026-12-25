// Prepares a throwaway treasury for the deployment check: new Testnet wallets and a test coin.
// Prints nothing secret. The keys go only to GITHUB_ENV, are masked in the logs, and control test money only.
import { appendFile } from "node:fs/promises";
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";

const horizonUrl = process.env.STELLAR_HORIZON_URL || "https://horizon-testnet.stellar.org";
const rpcUrl = process.env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
const output = process.env.GITHUB_ENV;
if (!output) throw new Error("GITHUB_ENV is required: it names the file that receives the new settings");

const horizon = new Horizon.Server(horizonUrl);
const rpcServer = new rpc.Server(rpcUrl);
const [signer, manager, issuer] = [Keypair.random(), Keypair.random(), Keypair.random()];
for (const wallet of [signer, manager, issuer]) console.log(`::add-mask::${wallet.secret()}`);

await Promise.all([signer, manager, issuer].map(async (wallet) => {
  const funded = await fetch(`https://friendbot.stellar.org?addr=${wallet.publicKey()}`);
  if (!funded.ok) throw new Error(`Friendbot could not fund ${wallet.publicKey()}: HTTP ${funded.status}`);
}));

const asset = new Asset("USDC", issuer.publicKey());
const build = (account, ...operations) => {
  const builder = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 100), networkPassphrase: Networks.TESTNET });
  for (const operation of operations) builder.addOperation(operation);
  return builder.setTimeout(120).build();
};

const funding = build(
  await horizon.loadAccount(signer.publicKey()),
  Operation.changeTrust({ asset }),
  Operation.payment({ source: issuer.publicKey(), destination: signer.publicKey(), asset, amount: "60000" }),
);
funding.sign(signer, issuer);
await horizon.submitTransaction(funding);

const wrapper = await rpcServer.prepareTransaction(build(
  await rpcServer.getAccount(issuer.publicKey()),
  Operation.createStellarAssetContract({ asset }),
));
wrapper.sign(issuer);
const sent = await rpcServer.sendTransaction(wrapper);
const result = await rpcServer.pollTransaction(sent.hash, { attempts: 40 });
if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`The test coin contract finished with ${result.status}`);

await appendFile(output, `${Object.entries({
  STELLAR_SIGNER_SECRET: signer.secret(),
  ASGARD_LIVE_MANAGER_SECRET: manager.secret(),
  ASGARD_ADMIN_WALLET: manager.publicKey(),
  TREASURY_ASSET_CODE: asset.code,
  TREASURY_ASSET_ISSUER: issuer.publicKey(),
  SOROBAN_ASSET_CONTRACT_ID: asset.contractId(Networks.TESTNET),
}).map(([key, value]) => `${key}=${value}`).join("\n")}\n`);
console.log(`Test treasury wallet ${signer.publicKey()} holds 60,000 test USDC`);
