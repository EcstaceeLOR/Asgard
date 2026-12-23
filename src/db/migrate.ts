import { access, readdir, readFile } from "node:fs/promises";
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

    const candidateDirectories = [
      process.env.ASGARD_MIGRATIONS_DIR,
      join(currentDirectory, "migrations"),
      join(process.cwd(), "src", "db", "migrations"),
    ].filter((directory): directory is string => Boolean(directory));
    let migrationDirectory: string | undefined;
    for (const candidate of candidateDirectories) {
      try {
        await access(candidate);
        migrationDirectory = candidate;
        break;
      } catch {
        // Try the next known source or compiled location.
      }
    }
    if (!migrationDirectory) throw new Error("Database migration directory was not found");
    const migrationFiles = (await readdir(migrationDirectory))
      .filter((file) => /^\d+_[a-z0-9_]+\.sql$/.test(file))
      .sort();

    for (const migrationFile of migrationFiles) {
      const version = migrationFile.replace(/\.sql$/, "");
      const existing = await client.query<{ version: string }>(
        "SELECT version FROM schema_migrations WHERE version = $1",
        [version],
      );

      if (existing.rowCount === 0) {
        await client.query(await readFile(join(migrationDirectory, migrationFile), "utf8"));
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
        console.log(`Applied migration ${version}`);
      } else {
        console.log(`Migration ${version} is already applied`);
      }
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
