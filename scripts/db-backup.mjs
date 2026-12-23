import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { spawn } from "node:child_process";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const output = resolve(process.argv[2] || `backups/asgard-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.dump`);

await mkdir(dirname(output), { recursive: true });
await new Promise((resolvePromise, reject) => {
  const child = spawn("pg_dump", ["--format=custom", "--no-owner", "--file", output, databaseUrl], { stdio: "inherit" });
  child.once("error", reject);
  child.once("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`pg_dump exited with code ${code}`)));
});
console.log(`Database backup written to ${output}`);
