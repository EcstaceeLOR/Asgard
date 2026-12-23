import { loadConfig } from "./config/env.js";
import { createApiServer } from "./api/server.js";
import { createDbPool } from "./db/client.js";
import { TreasuryRepository } from "./db/repositories/treasury.js";
import { PaymentRequestService } from "./services/payment-requests.js";

const config = loadConfig();
const pool = createDbPool(config.databaseUrl);
const server = createApiServer({
  treasuryRepository: new TreasuryRepository(pool),
  paymentRequestService: new PaymentRequestService(pool),
});

server.listen(config.port, "0.0.0.0", () => {
  console.log(`Asgard API listening on 0.0.0.0:${config.port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down`);
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
