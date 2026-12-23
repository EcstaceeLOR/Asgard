import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config/env.js";
import { createDbPool } from "./client.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));

async function migrate(): Promise<void> {
  const config = loadConfig();
  const pool = createDbPool(config.databaseUrl);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const migrationPath = join(currentDirectory, "migrations", "001_initial.sql");
    const migration = await readFile(migrationPath, "utf8");
    const version = "001_initial";
    const existing = await client.query<{ version: string }>(
      "SELECT version FROM schema_migrations WHERE version = $1",
      [version],
    );

    if (existing.rowCount === 0) {
      await client.query(migration);
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
      console.log(`Applied migration ${version}`);
    } else {
      console.log(`Migration ${version} is already applied`);
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
