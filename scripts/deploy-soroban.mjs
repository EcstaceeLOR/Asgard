import "dotenv/config";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Asset, Contract, Keypair, Networks, Operation, StrKey, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";
import pg from "pg";

const { Pool } = pg;

const networkPassphrase = (network) => network === "public" ? Networks.PUBLIC : Networks.TESTNET;
const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const optional = (name, fallback) => process.env[name]?.trim() || fallback;
const contractIdPattern = /^C[A-Z2-7]{55}$/;

const config = {
  network: process.env.STELLAR_NETWORK || "testnet",
  rpcUrl: required("SOROBAN_RPC_URL"),
  signerSecret: required("STELLAR_SIGNER_SECRET"),
  assetContractId: required("SOROBAN_ASSET_CONTRACT_ID"),
  assetCode: required("TREASURY_ASSET_CODE"),
  assetIssuer: required("TREASURY_ASSET_ISSUER"),
  assetDecimals: Number(optional("TREASURY_ASSET_DECIMALS", "7")),
  databaseUrl: required("DATABASE_URL"),
  wasmPath: resolve(process.env.SOROBAN_WASM_PATH || "contracts/treasury/asgard_treasury.wasm"),
  organizationId: optional("ASGARD_ORGANIZATION_ID", "00000000-0000-4000-8000-000000000001"),
  treasuryId: optional("ASGARD_TREASURY_ID", "00000000-0000-4000-8000-000000000002"),
  assetId: optional("ASGARD_ASSET_ID", "00000000-0000-4000-8000-000000000003"),
  depositAmount: process.env.TREASURY_DEPOSIT_AMOUNT?.trim() || "0",
  managerWallet: process.env.ASGARD_ADMIN_WALLET?.trim() || null,
};

if (config.network !== "testnet" && process.env.ALLOW_PUBLIC_DEPLOYMENT !== "1") {
  throw new Error("Contract deployment is limited to Stellar Testnet. Set ALLOW_PUBLIC_DEPLOYMENT=1 only after an explicit production review.");
}

const signer = Keypair.fromSecret(config.signerSecret);
if (!contractIdPattern.test(config.assetContractId)) {
  throw new Error("SOROBAN_ASSET_CONTRACT_ID must be a real Soroban asset contract ID beginning with C");
}
if (!Number.isInteger(config.assetDecimals) || config.assetDecimals < 0 || config.assetDecimals > 7) {
  throw new Error("TREASURY_ASSET_DECIMALS must be an integer from 0 through 7");
}
if (!/^\d+$/.test(config.depositAmount)) throw new Error("TREASURY_DEPOSIT_AMOUNT must be a non-negative base-unit integer");
const rpcServer = new rpc.Server(config.rpcUrl);
const passphrase = networkPassphrase(config.network);
const { signTransaction } = contract.basicNodeSigner(signer, passphrase);
const explorerBase = config.network === "public"
  ? "https://stellar.expert/explorer/public/tx"
  : "https://stellar.expert/explorer/testnet/tx";

async function verifyAssetContract() {
  const expectedAssetContractId = new Asset(config.assetCode, config.assetIssuer).contractId(passphrase);
  if (expectedAssetContractId !== config.assetContractId) {
    throw new Error("SOROBAN_ASSET_CONTRACT_ID does not match TREASURY_ASSET_CODE and TREASURY_ASSET_ISSUER");
  }

  const decimals = await rpcServer.queryContract(config.assetContractId, "decimals");
  if (Number(decimals.result) !== config.assetDecimals) {
    throw new Error(`Asset decimals mismatch: expected ${config.assetDecimals}, received ${decimals.result}`);
  }

  if (config.depositAmount !== "0") {
    const balance = await rpcServer.queryContract(config.assetContractId, "balance", { id: signer.publicKey() });
    if (BigInt(balance.result) < BigInt(config.depositAmount)) {
      throw new Error("The signer does not hold enough of the configured asset for TREASURY_DEPOSIT_AMOUNT");
    }
  }
}

/** A new installation starts with a placeholder ID, which must not count as a contract that could be replaced. */
async function isDeployed(contractId) {
  if (!contractId || !StrKey.isValidContract(contractId)) return false;
  const { entries } = await rpcServer.getLedgerEntries(new Contract(contractId).getFootprint());
  return entries.length > 0;
}

async function submit(operation) {
  const account = await rpcServer.getAccount(signer.publicKey());
  const transaction = new TransactionBuilder(account, {
    fee: "1000000",
    networkPassphrase: passphrase,
  })
    .addOperation(operation)
    .setTimeout(180)
    .build();
  const prepared = await rpcServer.prepareTransaction(transaction);
  prepared.sign(signer);
  const transactionHash = Buffer.from(prepared.hash()).toString("hex");
  const submitted = await rpcServer.sendTransaction(prepared);
  if (submitted.status === "ERROR") throw new Error(`Transaction ${transactionHash} was rejected by Soroban RPC`);
  const result = await rpcServer.pollTransaction(transactionHash, {
    attempts: 60,
    sleepStrategy: (iteration) => Math.min(3000, rpc.BasicSleepStrategy(iteration)),
  });
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${transactionHash} finished with ${result.status}`);
  }
  return {
    transactionHash,
    ledger: result.ledger,
    explorerUrl: `${explorerBase}/${transactionHash}`,
  };
}

async function invoke(client, method, args) {
  const transaction = await contract.Client.invoke(client, method, args, {
    fee: "1000000",
    timeoutInSeconds: 180,
  });
  const sent = await transaction.signAndSend();
  return {
    result: sent.result,
    transactionHash: sent.sendTransactionResponse?.hash || null,
  };
}

async function deployContract(wasm) {
  const wasmHash = createHash("sha256").update(wasm).digest();
  const upload = await submit(Operation.uploadContractWasm({ wasm }));
  const deployment = await contract.Client.deploy(null, {
    wasmHash,
    address: signer.publicKey(),
    rpcUrl: config.rpcUrl,
    networkPassphrase: passphrase,
    publicKey: signer.publicKey(),
    signTransaction,
    fee: "1000000",
    timeoutInSeconds: 180,
  });
  const sent = await deployment.signAndSend();
  const contractId = typeof sent.result === "string" ? sent.result : sent.result?.options?.contractId;
  const transactionHash = sent.sendTransactionResponse?.hash || null;
  if (!contractId || !contractIdPattern.test(contractId)) throw new Error(`Soroban deploy did not return a contract ID: ${contractId}`);
  return {
    contractId,
    wasmHash: Buffer.from(wasmHash).toString("hex"),
    upload,
    transactionHash,
    explorerUrl: transactionHash ? `${explorerBase}/${transactionHash}` : null,
  };
}

async function configureContract(contractId, pool) {
  const client = await contract.Client.from({
    contractId,
    rpcUrl: config.rpcUrl,
    networkPassphrase: passphrase,
    publicKey: signer.publicKey(),
    signTransaction,
  });
  const admin = signer.publicKey();
  const approvals = [];
  approvals.push(await invoke(client, "initialize", { admin, asset: config.assetContractId }));
  approvals.push(await invoke(client, "set_approver", { caller: admin, approver: admin, enabled: true }));
  approvals.push(await invoke(client, "set_settlement_operator", { caller: admin, operator: admin, enabled: true }));

  const allocationRows = await pool.query(`
    SELECT a.id, a.allocation_key, a.limit_amount::text, a.protected_reserve_floor::text,
      a.soroban_allocation_id, p.max_single_payment_amount::text
    FROM allocations a
    JOIN LATERAL (
      SELECT LEAST(max_single_payment_amount, a.limit_amount - a.protected_reserve_floor) AS max_single_payment_amount
      FROM policy_configs
      WHERE allocation_id = a.id
      ORDER BY effective_from DESC, version DESC
      LIMIT 1
    ) p ON true
    JOIN treasury_accounts t ON t.id = a.treasury_id
    WHERE t.organization_id = $1 AND a.status = 'active'
    ORDER BY a.created_at ASC, a.allocation_key ASC
  `, [config.organizationId]);
  if (allocationRows.rowCount === 0) throw new Error("No active allocations found; run npm run db:seed first");

  const allocationMap = new Map();
  for (const allocation of allocationRows.rows) {
    const created = await invoke(client, "create_allocation", {
      caller: admin,
      name: allocation.allocation_key,
      limit: BigInt(allocation.limit_amount),
      protected_reserve_floor: BigInt(allocation.protected_reserve_floor),
      max_single_payment: BigInt(allocation.max_single_payment_amount),
    });
    const allocationResult = created.result?.unwrap ? created.result.unwrap() : created.result;
    const allocationId = Number(allocationResult);
    if (!Number.isInteger(allocationId) || allocationId <= 0) throw new Error(`Invalid on-chain allocation ID for ${allocation.allocation_key}`);
    allocationMap.set(allocation.id, allocationId);
    await pool.query("UPDATE allocations SET soroban_allocation_id = $2 WHERE id = $1", [allocation.id, allocationId]);
  }

  const recipients = await pool.query(`
    SELECT DISTINCT r.stellar_address, r.id, ar.allocation_id
    FROM recipients r
    JOIN allocation_recipients ar ON ar.recipient_id = r.id
    JOIN allocations a ON a.id = ar.allocation_id
    JOIN treasury_accounts t ON t.id = a.treasury_id
    WHERE t.organization_id = $1 AND r.approved = true
  `, [config.organizationId]);
  for (const recipient of recipients.rows) {
    approvals.push(await invoke(client, "set_recipient_approval", { caller: admin, recipient: recipient.stellar_address, approved: true }));
    approvals.push(await invoke(client, "set_allocation_recipient", {
      caller: admin,
      allocation_id: allocationMap.get(recipient.allocation_id),
      recipient: recipient.stellar_address,
      allowed: true,
    }));
  }

  const categories = await pool.query(`
    SELECT ac.allocation_id, c.key
    FROM allocation_categories ac
    JOIN expense_categories c ON c.id = ac.category_id
    JOIN allocations a ON a.id = ac.allocation_id
    JOIN treasury_accounts t ON t.id = a.treasury_id
    WHERE t.organization_id = $1
  `, [config.organizationId]);
  for (const category of categories.rows) {
    approvals.push(await invoke(client, "set_allocation_category", {
      caller: admin,
      allocation_id: allocationMap.get(category.allocation_id),
      category: category.key,
      allowed: true,
    }));
  }
  if (config.managerWallet) {
    // From here on only this wallet can approve payments or set the agent's spending limits.
    approvals.push(await invoke(client, "set_manager", { caller: admin, manager: config.managerWallet }));
  }
  let deposit = null;
  if (config.depositAmount !== "0") {
    deposit = await invoke(client, "deposit", {
      from: admin,
      amount: BigInt(config.depositAmount),
    });
    approvals.push(deposit);
  }
  return { transactionCount: approvals.length, allocationMap, deposit };
}

async function main() {
  const wasm = await readFile(config.wasmPath);
  const pool = new Pool({ connectionString: config.databaseUrl, max: 2 });
  try {
    await verifyAssetContract();
    const existing = await pool.query("SELECT soroban_contract_id FROM treasury_accounts WHERE id = $1", [config.treasuryId]);
    if (existing.rowCount !== 1) throw new Error(`Treasury ${config.treasuryId} was not found; run npm run db:seed first`);
    if (process.env.FORCE_REDEPLOY !== "1" && await isDeployed(existing.rows[0].soroban_contract_id)) {
      throw new Error(`Treasury already has Soroban contract ${existing.rows[0].soroban_contract_id}; set FORCE_REDEPLOY=1 only for an intentional replacement`);
    }
    const deployed = await deployContract(wasm);
    const configured = await configureContract(deployed.contractId, pool);
    await pool.query(`
      UPDATE treasury_accounts
      SET soroban_contract_id = $2, stellar_public_key = $3, updated_at = now()
      WHERE id = $1
    `, [config.treasuryId, deployed.contractId, signer.publicKey()]);
    await pool.query(`
      UPDATE assets
      SET soroban_contract_id = $2
      WHERE id = $1 AND treasury_id = $3
    `, [config.assetId, config.assetContractId, config.treasuryId]);
    console.log(JSON.stringify({
      network: config.network,
      contractId: deployed.contractId,
      wasmHash: deployed.wasmHash,
      uploadTransaction: deployed.upload,
      deploymentTransaction: deployed.transactionHash ? { hash: deployed.transactionHash, explorerUrl: deployed.explorerUrl } : null,
      configurationTransactions: configured.transactionCount,
      depositTransaction: configured.deposit?.transactionHash || null,
      signerPublicKey: signer.publicKey(),
      managerWallet: config.managerWallet,
      nextStep: "Set SOROBAN_CONTRACT_ID to this contract ID before starting the API.",
    }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
