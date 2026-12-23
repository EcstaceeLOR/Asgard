import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { spawn } from "node:child_process";

const databaseUrl = process.env.DATABASE_URL;
const input = process.argv[2] ? resolve(process.argv[2]) : undefined;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
if (!input) throw new Error("Usage: npm run db:restore -- path/to/backup.dump");
await access(input);

await new Promise((resolvePromise, reject) => {
  const child = spawn("pg_restore", ["--clean", "--if-exists", "--no-owner", "--dbname", databaseUrl, input], { stdio: "inherit" });
  child.once("error", reject);
  child.once("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`pg_restore exited with code ${code}`)));
});
console.log(`Database restored from ${input}`);
