# Asgard

**Every payment. The right budget. The right approval.**

Asgard helps small businesses that pay in stablecoins spend from the right budget. When someone asks to pay a contractor, Asgard works out which budget should cover it, checks the rules, and puts the money on hold on Stellar straight away, so nobody else can promise the same funds. The financial manager then approves, and a Soroban contract makes the payment.

A company with 9,000 USDC does not always have 9,000 USDC to spend. Some of it is payroll. Some belongs to another client's project. Some is already promised. Asgard keeps those apart.

- **Live app:** https://asgard-flax.vercel.app (Stellar Testnet)
- **Treasury contract:** [`CAUQQZVVBKH5S3T7TMMDUZLAGZGMCTX7MKNBOAWONDR6M42MHQJ5ZBNR`](https://stellar.expert/explorer/testnet/contract/CAUQQZVVBKH5S3T7TMMDUZLAGZGMCTX7MKNBOAWONDR6M42MHQJ5ZBNR)

### Check it on-chain

One payment made through the Asgard API on Stellar Testnet:

- [Money held when the request was made](https://stellar.expert/explorer/testnet/tx/9d10802daa642d0e7cf8c178b4bb1e56c2605d7e1a14713b247fb804ccdcf7e2)
- [Payment sent after approval](https://stellar.expert/explorer/testnet/tx/7a8352d008edd5e17ebda131d6305d6395a24ac13f97e96c0e67fc109db19aed)

## Who it is for

Agencies, studios and other small teams that run several projects at once and pay contractors or suppliers in stablecoins. Today many track budgets in a spreadsheet and pay from one shared wallet, and the wallet knows nothing about the spreadsheet.

## How it works

1. **Request.** Say who to pay, how much and what for. Pick a budget, or let Asgard choose.
2. **Choose a budget.** Asgard tests every budget and explains the result. If the request names a budget, only that one is used. When it cannot pay, the request is refused rather than quietly charged to another project.
3. **Hold.** The money is held in the database and on Soroban before anyone approves. Two requests can never share the same funds.
4. **Approve.** Each organization has one admin, its financial manager, who signs in with their Stellar wallet.
5. **Pay.** The contract checks its own copy of the rules and sends the funds.
6. **Record.** Balances update from the hold itself, and the payment links to its Stellar transactions.

Budget selection is ordinary, repeatable code ([`src/domain/allocation.ts`](src/domain/allocation.ts)). The same request and balances always give the same answer.

## How to run

You need Node.js 22 or newer and Docker.

```bash
cp .env.example .env
npm ci && npm --prefix web ci
docker compose up -d postgres
npm run db:migrate && npm run db:seed
```

Then start the API and the website in two terminals:

```bash
PORT=3001 npm run dev
npm run web:dev
```

On Windows PowerShell, start the API with `$env:PORT=3001; npm run dev`.

Open http://localhost:3000 and connect [Varial](https://www.varialwallet.com) (formerly Freighter). When running locally, the first wallet to connect becomes the financial manager. Later wallets join as requesters.

Without `STELLAR_SIGNER_SECRET` everything works except the on-chain steps: holds stay in the database, and sending a payment stops with a clear error instead of pretending to succeed. To send real testnet payments, deploy your own contract with [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), because only the contract's own signer can operate it.

### Settings

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection |
| `SOROBAN_CONTRACT_ID` | Treasury contract |
| `STELLAR_SIGNER_SECRET` | Operates the contract. Keep it on the server only |
| `ASGARD_ADMIN_WALLET` | Public key of the financial manager. Set this in production |
| `ASGARD_API_ORIGIN` | Used by the website to reach the API. Defaults to `http://127.0.0.1:3001` |

`.env.example` lists the rest.

### Tests

```bash
npm test                                      # rules, budget selection, sessions
ASGARD_INTEGRATION=1 npm run integration:test # full API against PostgreSQL
npm run contract:test                         # Soroban contract
```

The integration tests send four requests at once against one budget and check that exactly one succeeds. `ASGARD_LIVE_STELLAR=1` adds a test that makes a real testnet payment. Run that one by itself with `--test-name-pattern="live Stellar"`.

## Architecture

| Part | Job |
| --- | --- |
| `web/` (Next.js) | Requests, approvals, holds, history and reports |
| `src/` (Node.js, TypeScript) | Budget selection, rules, wallet login, settlement |
| PostgreSQL | Business records. Balances are kept in step with holds by a trigger |
| `contracts/treasury` (Rust, Soroban) | Holds the funds and enforces limits, recipients, categories and expiry |

The contract enforces the money rules independently. If the API made a mistake, the contract would still refuse a payment that breaks a budget's limits.

## What is not finished

- **Approval is checked by the API, not signed on-chain.** The manager proves who they are by signing in with their wallet. One server key then submits the hold, approval and payment to Soroban.
- **The USDC is a test token** we issued on Testnet. It is not Circle's USDC.
- **Payees and budgets are demo data.** There is no screen for creating them yet.
- **There is no AI yet.** Requests use a form.
- **One organization per deployment.** Balances and history can be viewed without signing in.
- The contract has not been audited. Do not use it with real money.

## License

[Apache 2.0](LICENSE)
