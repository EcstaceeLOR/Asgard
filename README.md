# Asgard

Asgard is a commitment-aware treasury control layer for Stellar. It helps a business ensure that each payment comes from an eligible budget, follows its financial policies, and cannot consume funds already committed elsewhere.

The product is being built as a working end-to-end application. The MVP must use Soroban for critical reservation and settlement rules and Stellar Testnet for real payment execution. Screens that only simulate a successful payment do not satisfy the project goal.

## Product principle

A treasury can have enough money overall while lacking enough money for a specific expense. Asgard keeps these states separate:

```text
total treasury balance
allocated funds
reserved funds
spent funds
available funds
```

For every allocation, the core invariant is:

```text
reserved_amount + spent_amount <= allocation_limit
```

## MVP outcome

An authorized requester submits a payment, Asgard identifies an eligible allocation, evaluates deterministic policies, reserves funds on Soroban, routes the request to a human approver when required, executes an authorized Stellar Testnet payment, reconciles the result, and displays an auditable settlement record.

The initial business treasury has three allocations:

- **Project Alpha** for approved development and project expenses
- **Project Beta** for a separate project budget
- **Payroll Reserve** for salaries and benefits, protected from ordinary vendor payments

The MVP supports approved recipients, expense categories, per-payment limits, reserve floors, requester and approver roles, reservation expiry, cancellation and failure release, replay protection, and transaction hashes.

## Core workflow

```text
Payment request
      ↓
Allocation and policy evaluation
      ↓
Soroban reservation
      ↓
Human approval
      ↓
Authorized Stellar payment
      ↓
Settlement reconciliation
      ↓
Audit record and updated balances
```

AI can convert natural language into a structured proposal, suggest an allocation, identify missing information, explain a policy result, and summarize activity. AI cannot approve payments, alter policies, access private keys, move funds, or bypass Soroban. The structured payment form remains fully usable with AI disabled.

## Product surfaces

The attached multi-page Asgard UI design is the visual reference. It defines the information hierarchy and visual language, while the application remains the source of truth for all data and state.

- **Overview** — treasury KPIs, available and reserved funds, allocation health, recent transactions, and policy explanations
- **Allocations** — budgets, utilization, recipients, categories, protected reserves, limits, and policy status
- **Approvals** — payment details, policy checklist, budget impact, approval decision, and settlement timeline
- **Reservations & Audit** — pending commitments, conflicts, release actions, event evidence, exports, and Stellar transaction links

The design direction uses deep navy and violet surfaces, neon purple active navigation, mint success states, amber warnings, rounded panels, and dense but readable financial tables.

## Architecture

| Layer | Responsibility |
| --- | --- |
| Next.js, TypeScript, Tailwind CSS | Product UI and treasury workflows |
| Node.js, TypeScript | API boundary, authorization, policy orchestration, and reconciliation |
| PostgreSQL | Business metadata, payment requests, invoices, user roles, explanations, and indexed events |
| Rust, Soroban | Treasury control, allocations, reservations, policy-critical checks, settlement, expiry, and emitted events |
| Stellar Testnet | Real asset transfers and verifiable transaction records |

PostgreSQL may index and explain what happened. It must not replace Soroban as the authority for critical reservation and settlement state.

## First build backlog

The implementation plan and acceptance criteria live in [Issue #1 — Build Asgard MVP end to end](https://github.com/EcstaceeLOR/Asgard/issues/1).

The work is decomposed into these implementation issues:

- [Issue #2 — Foundation domain model and API](https://github.com/EcstaceeLOR/Asgard/issues/2)
- [Issue #3 — Soroban treasury control contract](https://github.com/EcstaceeLOR/Asgard/issues/3)
- [Issue #4 — Deterministic policy engine and roles](https://github.com/EcstaceeLOR/Asgard/issues/4)
- [Issue #5 — Stellar Testnet settlement and reconciliation](https://github.com/EcstaceeLOR/Asgard/issues/5)
- [Issue #6 — Frontend foundation and core views](https://github.com/EcstaceeLOR/Asgard/issues/6)
- [Issue #7 — Approvals, reservations, and audit workflows](https://github.com/EcstaceeLOR/Asgard/issues/7)
- [Issue #8 — Integration tests and reproducible demo runbook](https://github.com/EcstaceeLOR/Asgard/issues/8)

The first vertical slice is complete only when it can demonstrate all of the following:

1. A valid Alpha payment is approved, reserved, executed, and reconciled.
2. An unauthorized Beta expense cannot use Alpha funds.
3. Payroll Reserve rejects an ordinary vendor payment.
4. Conflicting pending requests cannot reserve more than an allocation contains.
5. Cancellation or expiry releases a reservation.
6. A completed payment displays its allocation, policy result, approval, Stellar transaction hash, and updated balances.

## Local development

Issue #2 provides the working foundation for the application and database. Run the following commands from the repository root:

```bash
cp .env.example .env
npm install
docker compose up -d postgres
npm run db:migrate
npm run db:seed
npm run dev
```

The foundation API exposes:

- `GET /healthz` for service health
- `GET /api/v1/treasury` for the active treasury, configured asset, and allocation snapshots
- `GET /api/v1/allocations` for allocation snapshots

Issue #4 adds deterministic payment policy and role-protected mutation endpoints:

- `POST /api/v1/payment-requests` creates an idempotent request and stores a versioned policy evaluation
- `GET /api/v1/payment-requests/:id` returns the request, policy evidence, and latest approval
- `POST /api/v1/payment-requests/:id/approval` records an idempotent approval or rejection

Mutation requests require the authenticated user UUID in `x-user-id`. Requesters can create payment requests; approvers can approve or reject them; admins can perform both. Every mutation requires an idempotency key. Policy results are deterministic `pass`, `fail`, or `missing` outcomes with ordered checks, exact observed values, and the policy version used. A failed policy is persisted as `rejected`; missing policy information remains `pending_policy`; a passing policy enters `pending_approval` when approval is required.

Issue #5 adds live Stellar settlement and reconciliation:

- `POST /api/v1/payment-requests/:id/settlement` reserves, approves, and settles an approved request through Soroban
- `GET /api/v1/payment-requests/:id/settlement` returns durable submission, ledger, explorer, and failure evidence
- The reconciliation worker indexes Soroban events by contract and ledger cursor and repairs settlement state from on-chain evidence

Set `STELLAR_SIGNER_SECRET` only in the runtime secret store for live execution. The signer must be funded and configured as the Soroban approver and settlement operator. Each allocation needs its `soroban_allocation_id`, and the deployed contract ID must be registered on the treasury row before settlement can run. Network failures are classified and persisted; a submitted transaction is never blindly resubmitted, and a failed reservation is released through Soroban before the request is marked failed.

Issue #6 adds the working web client under `web/`. Start the API on port 3001 and the frontend on port 3000:

```bash
PORT=3001 npm run dev
ASGARD_API_ORIGIN=http://127.0.0.1:3001 npm run web:dev
```

Copy `web/.env.example` to `web/.env.local` to set the API origin and the authenticated user UUID used by workflow mutations. The seeded admin UUID is provided only for local development; production authentication must supply the real user identity.

The Overview and Allocations views fetch live `/api/v1/treasury`, `/api/v1/activity`, and allocation-detail endpoints. Issue #7 adds working Payments, Approvals, Reservations, and Activity/Audit surfaces backed by the request, reservation, approval, and audit APIs. They derive balances from persisted allocation state, show honest loading/error/empty states, and never insert illustrative completed transactions.

## Reproducible verification runbook

Issue #8 provides the repeatable verification path for a clean checkout. The local integration suite uses the real PostgreSQL schema, API server, policy service, settlement service, and workflow routes. It intentionally runs without a Stellar signer by default, so an unconfigured settlement is asserted as `failed` with `STELLAR_NOT_CONFIGURED` and an audit event; the UI never renders that state as a completed Stellar payment.

```bash
cp .env.example .env
npm ci
docker compose up -d postgres
npm run db:migrate
npm run db:seed
npm run check
ASGARD_INTEGRATION=1 npm run integration:test
```

`npm run check` runs the TypeScript typecheck, unit tests, server build, and production web build. The integration suite starts an ephemeral API listener and verifies:

- an eligible Alpha request stores a passing policy checklist, appears in the approval queue, rejects requester self-approval, and transitions through admin approval;
- idempotent request, approval, and settlement retries return the original result while conflicting settlement keys fail clearly;
- settlement without a signer remains failed with an actionable message and audit evidence;
- unauthorized budget/category use, Payroll Reserve misuse, protected reserve floors, and insufficient available capacity are rejected with the exact failing policy check;
- reservation release refuses to claim success when a Soroban signer is unavailable.

The Soroban contract tests cover the on-chain half of the six MVP scenarios, including real reservation capacity conflicts, duplicate request IDs, protected reserve floors, unauthorized recipients/categories, cancellation, expiry, failed-settlement release, and successful settlement. Run them when the Rust toolchain is installed:

```bash
npm run contract:test
npm run contract:build
```

### Stellar Testnet smoke flow

The live smoke flow is opt-in because it submits a real Testnet transaction and requires funded credentials. Before running it, deploy the contract, register its contract ID on the seeded treasury, configure the signer as the contract approver and settlement operator, and fund the signer and treasury asset balance. Then run:

```bash
ASGARD_INTEGRATION=1 ASGARD_LIVE_STELLAR=1 npm run integration:test
```

The smoke flow creates a real request, approves it, reserves and settles it through Soroban, asserts the returned Testnet transaction hash and explorer URL, and runs the reconciliation worker against the configured contract. It does not substitute a mock hash or mark a failed submission as settled.

### Troubleshooting

- `ECONNREFUSED 127.0.0.1:5432`: run `docker compose up -d postgres`, wait for `docker compose ps` to show `healthy`, then rerun `npm run db:migrate` and `npm run db:seed`.
- `Database is not seeded`: rerun `npm run db:seed` against the same `DATABASE_URL` used by the API.
- `STELLAR_NOT_CONFIGURED`: expected for the default local run. Configure `STELLAR_SIGNER_SECRET` only in a runtime secret store when you intend to submit Testnet transactions.
- `SOROBAN_MAPPING_MISSING`: register the deployed Soroban contract on the treasury and ensure every allocation has its `soroban_allocation_id`.
- `confirmed settlement must include a Stellar transaction hash`: inspect the Soroban RPC response and signer/network configuration; never edit the database to manufacture evidence.
- Rust contract commands unavailable: install the pinned Rust/Soroban toolchain, then rerun `npm run contract:test`; the TypeScript/API checks remain independently runnable.

## Deployment

Issue #15 keeps deployment explicit and evidence-backed. Contract deployment is never run with a placeholder signer or asset. After building the pinned WASM, provide a funded Stellar Testnet signer and the real Soroban asset contract address through the runtime environment:

```bash
export STELLAR_SIGNER_SECRET='S...'
export SOROBAN_ASSET_CONTRACT_ID='C...'
npm run contract:deploy
```

`npm run contract:deploy` uploads and deploys `asgard_treasury.wasm`, initializes the contract, enables the signer as approver and settlement operator, mirrors active allocations/policies/categories/approved recipients from PostgreSQL, registers the contract and asset contract ID in PostgreSQL, and prints the deployment transaction evidence. It refuses public-network deployment unless `ALLOW_PUBLIC_DEPLOYMENT=1` is explicitly set.

The frontend is a separate Vercel project rooted at `web/`:

```bash
cd web
vercel link
vercel env add ASGARD_API_ORIGIN production
vercel --prod
```

`ASGARD_API_ORIGIN` must be the HTTPS URL of the deployed Asgard API; do not deploy production with the localhost default. Production identity is established by the connected Stellar wallet; no user ID is hardcoded into the browser bundle. The Vercel project configuration lives in `web/vercel.json`.

### Wallet sessions

The web application supports SEP-53 signed-message verification for Freighter, xBull, LOBSTR, and Albedo wallet adapters. A connection requests a five-minute challenge at `POST /api/v1/session/challenge`; the wallet signs the displayed login message locally, and `POST /api/v1/session/connect` verifies the Ed25519 signature against the stated Stellar public key. Challenges are single-use and expire. New wallet identities receive the requester role; approval authority must be granted by an existing workspace administrator. Asgard never receives or stores a secret key.

The API can run on any container host that supports Node 22. The repository includes a production `Dockerfile`; it listens on `PORT` and exposes `/healthz` for process liveness and `/readyz` for PostgreSQL readiness. Set `ASGARD_WEB_ORIGIN` to the exact HTTPS Vercel origin so browser preflight requests are accepted without enabling wildcard CORS. Run migrations as a release step before starting the API:

```bash
npm run db:migrate
npm run db:seed # only for a controlled first-time environment
node dist/index.js
```

Every response uses a stable JSON envelope with a request ID. Monetary values are stored in lossless base units and returned as strings or `bigint` values inside the application boundary. The API and UI expose Soroban evidence without moving financial authority out of the contract.

Issue #3 adds the Soroban treasury contract under `contracts/treasury`. Its local checks can be run with:

```bash
cargo test -p asgard-treasury
cargo build -p asgard-treasury --target wasm32v1-none --release
```

The wasm artifact is written to `target/wasm32v1-none/release/asgard_treasury.wasm`. The repository pins the Soroban SDK and build-system version in the workspace configuration so contract builds fail clearly when the toolchain is incompatible.

Run the foundation checks with:

```bash
npm run typecheck
npm test
npm run build
```

Do not treat illustrative data from the design PDF as production state. Seed data exists to make local development deterministic, and every settlement shown as complete must be backed by a real Testnet transaction.

The seeded treasury and recipients use deterministic valid Stellar public keys. The seeded treasury has no Soroban contract ID until Issue #3 deploys and registers the real contract. Set `SOROBAN_CONTRACT_ID` in `.env` when the contract is available.

## Non-goals for the MVP

Cross-chain payments, bank integrations, voice commands, advanced forecasting, full accounting integrations, autonomous approvals, complex supplier identity verification, enterprise procurement systems, and mainnet financial operations are outside the first release.

## Status

Issues #2–#8 now provide the typed domain model, PostgreSQL schema and migrations, deterministic seed data, environment validation, API conventions, policy and approval enforcement, the Soroban treasury control contract, live settlement adapters, reconciliation evidence, working responsive treasury/payment/approval/reservation/audit workflows, and a reproducible verification runbook. Deployment configuration for the contract, backend, and frontend is tracked separately in the deployment backlog.
