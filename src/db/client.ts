import { Pool, type PoolConfig } from "pg";

export function createDbPool(databaseUrl: string): Pool {
  const config: PoolConfig = {
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: "asgard-api",
  };
  return new Pool(config);
}
