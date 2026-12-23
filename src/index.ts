import { loadConfig } from "./config/env.js";
import { createApiServer } from "./api/server.js";
import { createDbPool } from "./db/client.js";
import { TreasuryRepository } from "./db/repositories/treasury.js";
import { PaymentRequestService } from "./services/payment-requests.js";
import { SettlementService } from "./services/settlement.js";
import { createSorobanAdapter } from "./stellar/soroban.js";
import { createReconciliationWorker } from "./services/reconciliation.js";
import { WorkflowService } from "./services/workflows.js";

const config = loadConfig();
const pool = createDbPool(config.databaseUrl);
const sorobanAdapter = createSorobanAdapter(
  config.sorobanRpcUrl,
  config.sorobanContractId,
  config.stellarSignerSecret,
  config.stellarNetwork,
);
const settlementService = new SettlementService(pool, sorobanAdapter);
const workflowService = new WorkflowService(pool, sorobanAdapter);
const server = createApiServer({
  treasuryRepository: new TreasuryRepository(pool),
  paymentRequestService: new PaymentRequestService(pool),
  settlementService,
  workflowService,
  ...(config.webOrigin ? { webOrigin: config.webOrigin } : {}),
  readiness: async () => {
    await pool.query("SELECT 1");
  },
});

const reconciliationWorker = config.stellarSignerSecret
  ? createReconciliationWorker(pool, config.sorobanRpcUrl, config.sorobanContractId)
  : null;
const reconciliationTimer = reconciliationWorker
  ? setInterval(() => void reconciliationWorker.runOnce().catch((error: unknown) => console.error("Reconciliation failed", error)), 15_000)
  : null;
reconciliationTimer?.unref();

server.listen(config.port, "0.0.0.0", () => {
  console.log(`Asgard API listening on 0.0.0.0:${config.port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down`);
  if (reconciliationTimer) clearInterval(reconciliationTimer);
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
