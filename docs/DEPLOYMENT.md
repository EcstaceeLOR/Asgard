# Asgard deployment runbook

This runbook deploys the contract, API, PostgreSQL schema, reconciliation worker, and Next.js frontend without treating simulated activity as settlement evidence.

## Check a release before deploying it

Pushing a version tag runs [`deployment.yml`](../.github/workflows/deployment.yml). It creates throwaway Testnet wallets, follows sections 3 and 4 below in an empty database, and then approves and sends real test payments. The run's summary links to the contract and the transactions.

```bash
git tag v1.0.0
git push origin v1.0.0
```

The check never touches the live contract or its keys. Railway (API) and Vercel (website) deploy the `main` branch on their own.

## 1. Build and verify

Use Node.js 22 or newer, Rust with the `wasm32v1-none` target, PostgreSQL 16 or Supabase Postgres, and the Stellar CLI or Stellar SDK.

```bash
npm ci
npm --prefix web ci
npm run typecheck
npm test
npm run build
npm run web:build
npm run contract:test
npm run contract:build
```

## 2. Runtime values

Set these only in a secret manager or a local gitignored `.env` file. Never put `STELLAR_SIGNER_SECRET` in GitHub, Vercel frontend variables, logs, or documentation.

```text
DATABASE_URL=postgresql://...
STELLAR_NETWORK=testnet
STELLAR_HORIZON_URL=https://horizon-testnet.stellar.org
SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
STELLAR_SIGNER_SECRET=S...
TREASURY_ASSET_CODE=USDC
TREASURY_ASSET_ISSUER=G...
TREASURY_ASSET_DECIMALS=7
SOROBAN_ASSET_CONTRACT_ID=C...
ASGARD_ADMIN_WALLET=G...   # financial manager; the only wallet the contract lets approve
```

The signer must be funded on Testnet and is used as the contract deployer, approver, settlement operator, and treasury account recorded by Asgard. `SOROBAN_ASSET_CONTRACT_ID` must be the real Soroban contract ID for the configured issued asset, not the issuer account and not the treasury contract. For a classic issued asset, deploy its Stellar Asset Contract wrapper before using the ID:

```bash
stellar contract asset deploy \
  --asset "${TREASURY_ASSET_CODE}:${TREASURY_ASSET_ISSUER}" \
  --source-account your-testnet-wallet \
  --network testnet
stellar contract id asset --asset "${TREASURY_ASSET_CODE}:${TREASURY_ASSET_ISSUER}" --network testnet
```

Verify the wrapper with a read-only `decimals` call and confirm the signer has enough balance for `TREASURY_DEPOSIT_AMOUNT` before deploying Asgard.

## 3. Deploy and configure Soroban

Run migrations and seed before contract configuration:

```bash
npm run db:migrate
npm run db:seed
npm run contract:deploy
```

The deployment script builds the pinned WASM, uploads and deploys it, initializes the contract, enables the signer as approver and settlement operator, mirrors allocations, policies, recipients, and categories from PostgreSQL, and records the deployed contract and asset contract IDs in the database. It prints public deployment evidence only: contract ID, WASM hash, transaction hashes, ledger values, and explorer URLs.

To fund the newly deployed treasury during the same run, set `TREASURY_DEPOSIT_AMOUNT` in asset base units. The signer must already hold that asset. For a new installation, set `SOROBAN_CONTRACT_ID` to the placeholder used in [`deployment.yml`](../.github/workflows/deployment.yml) until you have your own. A deployment will refuse to replace a contract that exists on the network unless `FORCE_REDEPLOY=1` is explicitly set.

After deployment, set the printed contract ID as `SOROBAN_CONTRACT_ID` in the API runtime.

### Update the contract later

The contract keeps its address, budgets and funds when its code changes. Upload the new WASM, set its SHA-256 hash as `SOROBAN_WASM_HASH` on the API, and restart it. The Budgets page then asks the financial manager to sign the update. The server cannot make this change by itself.

## 4. Run the backend

The production start command applies migrations, runs the idempotent seed, then starts the API and reconciliation worker:

```bash
npm run build
npm run start:production
```

The API exposes:

- `GET /healthz` — returns HTTP 200 only after the database and migrations are ready.
- `GET /api/v1/treasury` — treasury and allocation overview.
- `POST /api/v1/payment-requests` — authenticated payment-request creation.

For a container deployment:

```bash
docker build -t asgard-api .
docker run --env-file .env -p 3001:3000 asgard-api
```

The container runs the reconciliation worker in the same process. Set `RECONCILIATION_INTERVAL_MS` to control the polling interval, with a minimum of five seconds.

## 5. Database backup and restore

Use the same `DATABASE_URL` as the API. Back up before migrations or contract replacement:

```bash
npm run db:backup -- backups/asgard-before-release.dump
npm run db:restore -- backups/asgard-before-release.dump
```

Restores are destructive because `pg_restore` uses `--clean --if-exists`. Stop the API before restoring and verify the restored migration table before restarting it.

## 6. Deploy the frontend to Vercel

Create or select a Vercel project with `web/` as its root directory. Set only the public HTTPS API origin in Vercel:

```bash
cd web
vercel link
vercel env add ASGARD_API_ORIGIN production
vercel --prod
```

`ASGARD_API_ORIGIN` must point to the deployed API, for example `https://asgard-api.example.com`. The Vercel build intentionally fails when production points to localhost or another non-HTTPS origin.

Set `ASGARD_ADMIN_WALLET` on the API to the financial manager's public key. That wallet becomes the only admin; every other wallet joins as a requester. In production the API accepts only sessions issued after a wallet signs its login challenge.

## 7. Smoke verification

Verify the backend before opening the frontend:

```bash
curl -fsS https://asgard-api.example.com/healthz
curl -fsS https://asgard-api.example.com/api/v1/treasury
```

Then run the live Testnet flow against a test contract. `ASGARD_LIVE_MANAGER_SECRET` is the key of that contract's manager, so never use a real one:

```bash
ASGARD_INTEGRATION=1 ASGARD_LIVE_STELLAR=1 npm run integration:test
```

The smoke flow must return a real Stellar transaction hash, explorer URL, Soroban reservation evidence, and reconciliation result. Never edit PostgreSQL to manufacture a successful settlement.

## Rollback

- Frontend: redeploy the previous Vercel deployment.
- API: deploy the previous container image or tagged commit.
- Database: restore the pre-release backup only after stopping the API.
- Soroban: do not delete or rewrite a deployed contract. Pause the treasury or stop the API, preserve the contract ID and transaction evidence. To go back to earlier contract code, set its hash as `SOROBAN_WASM_HASH` and have the manager sign the update.
