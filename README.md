# Asgard

**Every payment. The right budget. The right approval.**

Asgard helps small businesses that pay in stablecoins spend from the right budget. When someone asks to pay a contractor, Asgard works out which budget should cover it, checks the rules, and puts the money on hold on Stellar straight away, so nobody else can promise the same funds. The financial manager then approves, and a Soroban contract makes the payment.

A company with 9,000 USDC does not always have 9,000 USDC to spend. Some of it is payroll. Some belongs to another client's project. Some is already promised. Asgard keeps those apart.

- **Live app:** https://asgard-flax.vercel.app (Stellar Testnet)
- **Treasury contract:** [`CA4IIB4EIYXCHWLMFLMYHYJBPUWVU7VJSMDVNIXNR2GUDLCBY42GH42R`](https://stellar.expert/explorer/testnet/contract/CA4IIB4EIYXCHWLMFLMYHYJBPUWVU7VJSMDVNIXNR2GUDLCBY42GH42R)

### Check it on-chain

Everything below is test USDC on Stellar Testnet, on 25 December 2026.

**On the current contract, in the live app:**

- The manager [unlocked 1,500 USDC of Project Alpha's backup amount](https://stellar.expert/explorer/testnet/tx/ec1016fdf376760d463953b92cbc927aed43aed85792d3a3c09d1c1bb6f3c69a), then [locked it again](https://stellar.expert/explorer/testnet/tx/9a268f2e1187394fa860ee516f6c1e6c670baf37cde6a498f87d68f0af068e56).
- The manager signed the agent's limits for [Project Alpha](https://stellar.expert/explorer/testnet/tx/8df4459c146da69e07f48c7803d83179b99b1d18d945e1e51414aa05b6b60e19) and [Project Beta](https://stellar.expert/explorer/testnet/tx/792f9c3f290bcee2161ce76714565b615c06b153352f00ab0392ffde026016e8): up to 500 USDC per payment and 7,000 in total for each.
- From one written instruction, the agent paid [200 USDC to Pixel Hub from Project Alpha](https://stellar.expert/explorer/testnet/tx/ddc1f29eb2a8241c75a02b8bd0f3881c4b237c949ccff4dfdfca11d62687138a) and [50 USDC to Dev Freelance from Project Beta](https://stellar.expert/explorer/testnet/tx/fb7f684e4d03a53048dd9e427c5dd1dafb914d9c354b8735d20e9bca88f71471).

**Earlier payments in the live app,** from [the previous contract](https://stellar.expert/explorer/testnet/contract/CAMWGQVJHKFETDF77JL4MP3L2H7MPDCPF6OLK2JAVHTT4NA4Y2T277TP):

| USDC | Budget | Paid to | Payment | Who allowed it |
| ---: | --- | --- | --- | --- |
| 2 | Project Alpha | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/4b698eb4bf5ffc9d5f0b557c1913052b49d632ca0670a85de94446ec4b11269e) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/3beebbf630af7df3f2659aa4a595f6a0faa07976aa6b908c10d548a01c0e4525) |
| 2 | Project Alpha | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/28f3a8a03450a8ce9e7bbc155ff3634f58d9a1fc7d03c2bd3f051114d89b0b1f) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/4315ff3fec9732238906343745a468559154c9ba0023b82047f923d40e257ca1) |
| 2 | Project Alpha | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/3c44b6fe12e2719fae401c4bf73f8fb85bae1ff7e845aec03e3d67df2748e85d) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/d56b03e25569582ee042f7c909b086fbad9cda7fde804ecbb6b546bb3eab0391) |
| 6 | Project Alpha | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/2e6c615961b7ea07aa8f940771af38bf2baddcc3e9e744c751de3e2a1c5fca40) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/29d345cf522261615ea3b3e832084926321b399db3268e55a77787aae4552899) |
| 6 | Project Beta | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/310723a97db2dc4d42f2c59b9fd2408ed16804f39c3a4fb175e7d768efbbf1ca) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/89e1448acecb1b0fcdd60133ae934b3b56df73dce3560e4e34dfc6abf14c3541) |
| 3 | Project Beta | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/c3b9e509b1d5055211a41a1c75dfe89e5d90aa4680157b4aa2eb4d26c5e69bc9) | Agent, within a limit the manager signed |
| 3 | Project Beta | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/23130d1ec23503cb71e3f6359c0339554f9491c96b2d99d002d9e08f53f572c9) | Agent, within a limit the manager signed |
| 4 | Project Beta | Pixel Hub | [view](https://stellar.expert/explorer/testnet/tx/4c51a4b47848a7fccfc0521e26510e14508eb94af0e228e9b1e057d6923db2bc) | Agent, within a limit the manager signed |
| 10 | Project Alpha | Cloud Stack | [view](https://stellar.expert/explorer/testnet/tx/a9bc2308c202d2bd043cb28569665d52ab9bab58b7c96e491f4a3f9fe4972587) | Agent, within a limit the manager signed |
| 1 | Project Beta | Pixel Hub | [view](https://stellar.expert/explorer/testnet/tx/0e3bd8728d18be632cb2d739d8e2f0a7e78febf2785060acabbfb6dab32548be) | Agent, within a limit the manager signed |

One earlier payment, [1 USDC from Project Alpha](https://stellar.expert/explorer/testnet/tx/a4a778cb6fcdbca2deb08c8e7dafc2d383b8c39aadda58db320284769a8d207b), was approved by the server's key, before approvals needed the manager's wallet.

**Moving the funds to the current contract.** The upgraded contract needed a new address, so all 46,961 USDC left in the previous contract (47,000 less the 39 paid above) was moved:

1. [The manager approved the move with their wallet](https://stellar.expert/explorer/testnet/tx/fd55f483da697e83321ad803011c01bef3275d2995d03b44993fcb696e105521)
2. [46,961 USDC left the previous contract](https://stellar.expert/explorer/testnet/tx/575f23b68146eb74984fc38b4599717edc3ec8474601e20b2f20db406458a865) for the server wallet
3. [46,961 USDC went into the current contract](https://stellar.expert/explorer/testnet/tx/82533243eeb22a35d9f4519f95e204ec1814eca334cdd37cc2c696ca183c3574)

This was moving our own test funds, not a customer payment. The current contract can be upgraded in place, so it should not be needed again.

**Upgrades signed by the manager.** On December 25, 2026 the manager's wallet signed [the upgrade that lets them add and remove budgets and payees](https://stellar.expert/explorer/testnet/tx/f46f1258f8989d25a1dceb71fc16b332b17a76c43a25f89fde84eaa2a90562bb), then [the one that stops budgets taking money from each other](https://stellar.expert/explorer/testnet/tx/51107178ab361a74fb40a7d52bdffd65b2cb0d6dbb508e9843b981089764d48d). The budgets and funds stayed in place.

**Test run on a separate contract.** Made through the Asgard API on Stellar Testnet, on [a test copy of the contract](https://stellar.expert/explorer/testnet/contract/CC4YQGNZUNBJM5AA2QLX5LYZJXZW65VFZJJKHII5VLPQQN37XK4JE6EH) that ran the code from before those two upgrades:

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

### Budgets stay separate

Budgets never pay for each other. The total balance is everything the contract holds, and money that is not in a budget is **unallocated**. A new budget, or more money for an existing one, can only come from there (`create_budget` and `add_budget_money`). When nothing is unallocated, a new budget is created empty and waits until money is sent to the contract address and the manager adds it. Removing a budget makes its money unallocated again, and its past payments stay in the history.

### Backup amounts

Part of each budget can be locked so that no payment can use it, approved or not. Only the financial manager can change that amount, on the Budgets page, by giving a reason and signing with their wallet. The contract checks the signature (`set_backup_amount`), and the change appears in the history.

### The payment agent

You can also write an instruction, on Overview or on the Agent page, such as *"Pay Dev Freelance 2 USDC for the Project Alpha website"*. The agent finds the details, picks the budget, holds the money, and asks when something is missing.

It can pay without a separate approval only inside a limit the financial manager has signed: one budget, a maximum per payment, a total, and an end date. The Soroban contract stores and enforces that limit (`grant_mandate` and `agent_pay` in [`contracts/treasury`](contracts/treasury/src/lib.rs)), so a confused or tricked agent cannot spend past it. Everything else waits for approval.

If a payee or budget is misspelt, the agent asks "Did you mean Pixel Hub?" and waits for a yes. When a message has several payments, the clear ones go ahead and the agent asks only about the rest.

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

**Deployment check.** Every version tag and pull request to `main` deploys Asgard from scratch on Stellar Testnet with throwaway wallets, then approves and sends real test payments. [See the runs](https://github.com/EcstaceeLOR/Asgard/actions/workflows/deployment.yml). Each one links to its contract and transactions.

## Architecture

| Part | Job |
| --- | --- |
| `web/` (Next.js) | Requests, approvals, holds, history and reports |
| `src/` (Node.js, TypeScript) | Budget selection, rules, wallet login, settlement |
| PostgreSQL | Business records. Balances are kept in step with holds by a trigger |
| `contracts/treasury` (Rust, Soroban) | Holds the funds and enforces limits, recipients, categories and expiry |

The contract enforces the money rules independently. If the API made a mistake, the contract would still refuse a payment that breaks a budget's limits.

## What is not finished

- **The server key places holds.** It cannot approve payments, change the agent's limits, add or remove budgets and payees, or give a budget money. The contract accepts those only from the financial manager's wallet.
- **The financial manager's wallet can replace the contract's code.** This lets us add features without moving the funds, but whoever controls that wallet can change every rule. No other key can do it.
- **The agent signs with that same server key**, not a separate one.
- **The USDC is a test token** we issued on Testnet. It is not Circle's USDC.
- **The payees and the first three budgets are demo data.** The financial manager can add and remove budgets and payees on the Budgets page. Each change needs their wallet signature.
- **The AI runs on a free Gemini plan.** It can be busy or reach its limit. Built-in rules then read the message, and they need plainer wording. On that plan, Google may use the messages and the names of payees, budgets and spending types to improve its products.
- **A payment that never reaches Stellar can stay "not confirmed".** If the network fails at the moment of sending, the money stays on hold and someone has to check it by hand.
- **One organization per deployment.** Balances and history can be viewed without signing in.
- The contract has not been audited. Do not use it with real money.

## License

[Apache 2.0](LICENSE)
