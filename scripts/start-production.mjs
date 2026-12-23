import { spawn } from "node:child_process";

const node = process.execPath;

function run(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(node, [script], { stdio: "inherit", env: process.env });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} exited with ${signal || `code ${code}`}`));
    });
  });
}

async function main() {
  await run("dist/src/db/migrate.js");
  await run("dist/src/db/seed.js");

  const api = spawn(node, ["dist/src/index.js"], { stdio: "inherit", env: process.env });
  const forward = (signal) => {
    if (api.exitCode === null) api.kill(signal);
  };
  process.once("SIGINT", () => forward("SIGINT"));
  process.once("SIGTERM", () => forward("SIGTERM"));

  await new Promise((resolve, reject) => {
    api.once("error", reject);
    api.once("exit", (code, signal) => {
      if (code === 0 || signal === "SIGTERM" || signal === "SIGINT") resolve();
      else reject(new Error(`Asgard API exited with ${signal || `code ${code}`}`));
    });
  });
}

main().catch((error) => {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: "error",
    service: "asgard-runtime",
    event: "startup_failed",
    message: error instanceof Error ? error.message : String(error),
  }));
  process.exitCode = 1;
});
