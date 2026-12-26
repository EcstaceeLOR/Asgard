import { loadConfig } from "./config/env.js";
import { createApiServer } from "./api/server.js";
import { createDbPool } from "./db/client.js";
import { TreasuryRepository } from "./db/repositories/treasury.js";
import { PaymentRequestService } from "./services/payment-requests.js";
import { SettlementService } from "./services/settlement.js";
import { Keypair } from "@stellar/stellar-sdk";
import { createContractSource } from "./stellar/contracts.js";
import { TestnetWorkspaceBuilder } from "./stellar/workspace-builder.js";
import { WorkspaceService } from "./services/workspaces.js";
import { reconcileWorkspaces } from "./services/reconciliation.js";
import { WorkflowService } from "./services/workflows.js";
import { AgentService } from "./services/agent.js";
import { InstructionReader } from "./services/ai-reader.js";
import { ManagerActionService } from "./services/manager-actions.js";

function log(level: "info" | "error", event: string, details: Record<string, unknown> = {}): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: "asgard-api",
    event,
    ...details,
  };
  (level === "error" ? console.error : console.log)(JSON.stringify(entry));
}

const config = loadConfig();
const pool = createDbPool(config.databaseUrl);
const contracts = createContractSource(config.sorobanRpcUrl, config.stellarSignerSecret, config.stellarNetwork, config.sorobanWasmHash);
// Free test money exists only on Testnet, so visitors can open workspaces only there.
const workspaceBuilder = config.stellarSignerSecret && config.stellarNetwork === "testnet"
  ? new TestnetWorkspaceBuilder(contracts, Keypair.fromSecret(config.stellarSignerSecret).publicKey(), config.sorobanContractId, config.sorobanWasmHash)
  : null;
const paymentRequestService = new PaymentRequestService(pool, contracts);
const settlementService = new SettlementService(pool, contracts);
const workflowService = new WorkflowService(pool, contracts);
const server = createApiServer({
  treasuryRepository: new TreasuryRepository(pool, {
    adminWallet: config.adminWallet,
    // Locally, the first wallet to connect becomes the admin so the demo works out of the box.
    firstWalletIsAdmin: config.adminWallet === undefined && config.nodeEnv !== "production",
  }),
  auth: { sessionSecret: config.sessionSecret, trustUserHeader: config.nodeEnv !== "production" },
  ...(config.webOrigin ? { webOrigin: config.webOrigin } : {}),
  paymentRequestService,
  settlementService,
  workflowService,
  agentService: new AgentService(pool, new InstructionReader(config.aiProvider), paymentRequestService, settlementService, contracts),
  managerActionService: new ManagerActionService(pool, contracts, paymentRequestService, settlementService),
  workspaceService: new WorkspaceService(pool, workspaceBuilder, (error, organizationId) => log("error", "workspace_setup_failed", {
    organizationId, message: error instanceof Error ? error.message : String(error),
  })),
  onUnexpectedError: (error, requestId) => log("error", "request_failed", {
    requestId, message: error instanceof Error ? error.message : String(error),
  }),
  healthCheck: async () => {
    const result = await pool.query<{ schema_ready: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'schema_migrations'
      ) AS schema_ready
    `);
    if (!result.rows[0]?.schema_ready) throw new Error("database migrations are not applied");
    return {
      database: "ok",
      migrations: "ok",
      signer: config.stellarSignerSecret ? "configured" : "not_configured",
      contract: "configured",
    };
  },
});

let reconciling = false;
async function reconcile(): Promise<void> {
  if (reconciling) return;
  reconciling = true;
  await reconcileWorkspaces(pool, config.sorobanRpcUrl, config.sorobanContractId).catch((error: unknown) => log("error", "reconciliation_failed", {
    message: error instanceof Error ? error.message : String(error),
  }));
  reconciling = false;
}
const reconciliationTimer = config.stellarSignerSecret
  ? setInterval(() => void reconcile(), config.reconciliationIntervalMs)
  : null;
reconciliationTimer?.unref();

server.listen(config.port, "0.0.0.0", () => {
  log("info", "api_started", { port: config.port, network: config.stellarNetwork, reconciliationIntervalMs: config.reconciliationIntervalMs });
});

async function shutdown(signal: string): Promise<void> {
  log("info", "api_shutdown_started", { signal });
  if (reconciliationTimer) clearInterval(reconciliationTimer);
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
  log("info", "api_shutdown_complete", { signal });
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
