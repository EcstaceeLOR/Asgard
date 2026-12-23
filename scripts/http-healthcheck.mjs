const url = process.argv[2] || `http://127.0.0.1:${process.env.PORT || "3000"}/healthz`;
const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
if (!response.ok) {
  console.error(`Health check failed with HTTP ${response.status}`);
  process.exitCode = 1;
} else {
  console.log("Health check passed");
}
