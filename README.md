# Asgard

**Every payment. The right budget. The right approval.**

Asgard helps small businesses that pay in stablecoins spend from the right budget. When someone asks to pay a contractor, Asgard works out which budget should cover it, checks the rules, and puts the money on hold on Stellar straight away, so nobody else can promise the same funds. The financial manager then approves, and a Soroban contract makes the payment.

A company with 9,000 USDC does not always have 9,000 USDC to spend. Some of it is payroll. Some belongs to another client's project. Some is already promised. Asgard keeps those apart.

- **Live app:** https://asgard-flax.vercel.app (Stellar Testnet)
- **Treasury contract:** [`CA4IIB4EIYXCHWLMFLMYHYJBPUWVU7VJSMDVNIXNR2GUDLCBY42GH42R`](https://stellar.expert/explorer/testnet/contract/CA4IIB4EIYXCHWLMFLMYHYJBPUWVU7VJSMDVNIXNR2GUDLCBY42GH42R)

### Check it on-chain

Made through the Asgard API on Stellar Testnet, on [a test copy of the contract](https://stellar.expert/explorer/testnet/contract/CC4YQGNZUNBJM5AA2QLX5LYZJXZW65VFZJJKHII5VLPQQN37XK4JE6EH) running the same code:

- [A payment approved by the manager's wallet](https://stellar.expert/explorer/testnet/tx/e5dcb7865cebe61958964a09644349a1ed0aab25fa2fa861248815288c7eb8d5), and [the payment being sent](https://stellar.expert/explorer/testnet/tx/e786f9a2c838d2635f2bac1287d8ee41f7a254babfb96ab73c68a8b945220426)
- [The manager signing a spending limit for the agent](https://stellar.expert/explorer/testnet/tx/77e667a6a796702f0310edcf9ede47b19eb652fdfb399e8c2873a2d1de9faefd), and [the agent paying within it](https://stellar.expert/explorer/testnet/tx/2efdf72e95fc54ac2a85961267ae86693049384a226dce661a17ecf19cea2b6c)
- [The manager unlocking part of a budget's backup amount](https://stellar.expert/explorer/testnet/tx/75a0fbd2b219ae1426d478d28dc1c9a3249534c37226caf9b1f08ee02a4b3acd)

## Who it is for

Agencies, studios and other small teams that run several projects at once and pay contractors or suppliers in stablecoins. Today many track budgets in a spreadsheet and pay from one shared wallet, and the wallet knows nothing about the spreadsheet.

## How it works

1. **Request.** Say who to pay, how much and what for. Pick a budget, or let Asgard choose.
2. **Choose a budget.** Asgard tests every budget and explains the result. If the request names a budget, only that one is used. When it cannot pay, the request is refused rather than quietly charged to another project.
3. **Hold.** The money is held in the database and on Soroban before anyone approves. Two requests can never share the same funds.
4. **Approve.** Each organization has one admin, its financial manager. They approve by signing with their own Stellar wallet, and the contract accepts nobody else.
5. **Pay.** The contract checks its own copy of the rules and sends the funds.
6. **Record.** Balances update from the hold itself, and the payment links to its Stellar transactions.

### Backup amounts

Part of each budget can be locked so that no payment can use it, approved or not. Only the financial manager can change that amount, on the Budgets page, by giving a reason and signing with their wallet. The contract checks the signature (`set_backup_amount`), and the change appears in the history.

### The payment agent

You can also write an instruction, on Overview or on the Agent page, such as *"Pay Dev Freelance 2 USDC for the Project Alpha website"*. The agent finds the details, picks the budget, holds the money, and asks when something is missing.

It can pay without a separate approval only inside a limit the financial manager has signed: one budget, a maximum per payment, a total, and an end date. The Soroban contract stores and enforces that limit (`grant_mandate` and `agent_pay` in [`contracts/treasury`](contracts/treasury/src/lib.rs)), so a confused or tricked agent cannot spend past it. Everything else waits for approval.

In the live app, Google Gemini reads the message and only turns words into details. Asgard then checks that the payee and amount really appear in the message ([`src/domain/instruction.ts`](src/domain/instruction.ts)). The model never chooses the budget, approves a payment or holds a key.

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
| `ASGARD_AI_BASE_URL`, `ASGARD_AI_API_KEY`, `ASGARD_AI_MODEL` | Optional. Any service with an OpenAI-compatible chat API |
| `ASGARD_API_ORIGIN` | Used by the website to reach the API. Defaults to `http://127.0.0.1:3001` |

`.env.example` lists the rest.

### Tests

```bash
npm test                                      # rules, budget selection, instructions, sessions
ASGARD_INTEGRATION=1 npm run integration:test # full API against PostgreSQL
npm run contract:test                         # Soroban contract
```

The integration tests send four requests at once against one budget and check that exactly one succeeds. `ASGARD_LIVE_STELLAR=1` adds a test that makes real testnet payments. It signs as the manager, so it needs a contract deployed for a throwaway wallet and that wallet's key in `ASGARD_LIVE_MANAGER_SECRET`. Run it by itself with `--test-name-pattern="live Stellar"`.

## Architecture

| Part | Job |
| --- | --- |
| `web/` (Next.js) | Requests, approvals, holds, history and reports |
| `src/` (Node.js, TypeScript) | Budget selection, rules, wallet login, settlement |
| PostgreSQL | Business records. Balances are kept in step with holds by a trigger |
| `contracts/treasury` (Rust, Soroban) | Holds the funds and enforces limits, recipients, categories and expiry |

The contract enforces the money rules independently. If the API made a mistake, the contract would still refuse a payment that breaks a budget's limits.

## What is not finished

- **The server key still sets up budgets.** It cannot approve payments or change the agent's limits, but it can create budgets and edit the list of approved payees in the contract. It cannot change the total or the backup amount of an existing budget. It also places holds.
- **The financial manager's wallet can replace the contract's code.** This lets us add features without moving the funds, but whoever controls that wallet can change every rule. No other key can do it.
- **The agent signs with that same server key**, not a separate one.
- **The USDC is a test token** we issued on Testnet. It is not Circle's USDC.
- **Payees and budgets are demo data.** There is no screen for creating them yet.
- **The AI runs on a free Gemini plan.** It can be busy or reach its limit. Built-in rules then read the message, and they need plainer wording. On that plan, Google may use the messages and the names of payees, budgets and spending types to improve its products.
- **A payment that never reaches Stellar can stay "not confirmed".** If the network fails at the moment of sending, the money stays on hold and someone has to check it by hand.
- **One organization per deployment.** Balances and history can be viewed without signing in.
- The contract has not been audited. Do not use it with real money.

## License

[Apache 2.0](LICENSE)
