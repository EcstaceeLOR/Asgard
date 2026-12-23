import "dotenv/config";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Keypair, Networks, Operation, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";
import pg from "pg";

const { Pool } = pg;

const networkPassphrase = (network) => network === "public" ? Networks.PUBLIC : Networks.TESTNET;
const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const config = {
  network: process.env.STELLAR_NETWORK || "testnet",
  rpcUrl: required("SOROBAN_RPC_URL"),
  signerSecret: required("STELLAR_SIGNER_SECRET"),
  assetContractId: required("SOROBAN_ASSET_CONTRACT_ID"),
  databaseUrl: required("DATABASE_URL"),
  wasmPath: resolve(process.env.SOROBAN_WASM_PATH || "target/wasm32v1-none/release/asgard_treasury.wasm"),
};

if (config.network !== "testnet" && process.env.ALLOW_PUBLIC_DEPLOYMENT !== "1") {
  throw new Error("Contract deployment is limited to Stellar Testnet. Set ALLOW_PUBLIC_DEPLOYMENT=1 only after an explicit production review.");
}

const signer = Keypair.fromSecret(config.signerSecret);
const rpcServer = new rpc.Server(config.rpcUrl);
const passphrase = networkPassphrase(config.network);
const explorerBase = config.network === "public"
  ? "https://stellar.expert/explorer/public/tx"
  : "https://stellar.expert/explorer/testnet/tx";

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
    signTransaction: signer,
    fee: "1000000",
    timeoutInSeconds: 180,
  });
  const sent = await deployment.signAndSend();
  const contractId = typeof sent.result === "string"
    ? sent.result
    : typeof sent.result?.contractId === "function"
      ? sent.result.contractId()
      : sent.result?.options?.contractId
        ? sent.result.options.contractId
      : String(sent.result);
  const transactionHash = sent.sendTransactionResponse?.hash || null;
  if (!/^C[A-Z2-7]{55}$/.test(contractId)) throw new Error(`Soroban deploy did not return a contract ID: ${contractId}`);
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
    signTransaction: signer,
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
      SELECT max_single_payment_amount
      FROM policy_configs
      WHERE allocation_id = a.id
      ORDER BY effective_from DESC, version DESC
      LIMIT 1
    ) p ON true
    JOIN treasury_accounts t ON t.id = a.treasury_id
    WHERE t.organization_id = $1 AND a.status = 'active'
    ORDER BY a.created_at ASC
  `, ["00000000-0000-4000-8000-000000000001"]);
  if (allocationRows.rowCount === 0) throw new Error("No active allocations found; run npm run db:seed first");

  const allocationMap = new Map();
  for (const [allocationIndex, allocation] of allocationRows.rows.entries()) {
    const created = await invoke(client, "create_allocation", {
      caller: admin,
      name: allocation.allocation_key,
      limit: BigInt(allocation.limit_amount),
      protected_reserve_floor: BigInt(allocation.protected_reserve_floor),
      max_single_payment: BigInt(allocation.max_single_payment_amount),
    });
    const parsedAllocationId = Number(created.result);
    const allocationId = Number.isInteger(parsedAllocationId) && parsedAllocationId > 0
      ? parsedAllocationId
      : allocationIndex + 1;
    if (allocationId !== parsedAllocationId) {
      console.log(`create_allocation returned an undecodable result for ${allocation.allocation_key}; using deterministic ID ${allocationId}`);
    }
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
  `, ["00000000-0000-4000-8000-000000000001"]);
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
  `, ["00000000-0000-4000-8000-000000000001"]);
  for (const category of categories.rows) {
    approvals.push(await invoke(client, "set_allocation_category", {
      caller: admin,
      allocation_id: allocationMap.get(category.allocation_id),
      category: category.key,
      allowed: true,
    }));
  }
  return { transactionCount: approvals.length, allocationMap };
}

async function main() {
  const wasm = await readFile(config.wasmPath);
  const pool = new Pool({ connectionString: config.databaseUrl, max: 2 });
  try {
    const deployed = await deployContract(wasm);
    console.log(`SOROBAN_DEPLOYED_CONTRACT_ID=${deployed.contractId}`);
    const configured = await configureContract(deployed.contractId, pool);
    await pool.query(`
      UPDATE treasury_accounts
      SET soroban_contract_id = $2, updated_at = now()
      WHERE id = $1
    `, ["00000000-0000-4000-8000-000000000002", deployed.contractId]);
    await pool.query(`
      UPDATE assets
      SET soroban_contract_id = $2
      WHERE treasury_id = $1
    `, ["00000000-0000-4000-8000-000000000002", config.assetContractId]);
    console.log(JSON.stringify({
      network: config.network,
      contractId: deployed.contractId,
      wasmHash: deployed.wasmHash,
      uploadTransaction: deployed.upload,
      deploymentTransaction: deployed.transactionHash ? { hash: deployed.transactionHash, explorerUrl: deployed.explorerUrl } : null,
      configurationTransactions: configured.transactionCount,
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
