<p align="center"><img src="web/public/icon.png" alt="" width="84"></p>
<h1 align="center">Asgard</h1>
<p align="center"><strong>Every payment. The right budget. The right approval.</strong></p>

<p align="center">
  <a href="https://asgard-flax.vercel.app"><strong>Open the live app</strong></a> ·
  <a href="https://youtu.be/-ij1zH9gxbU"><strong>Watch the demo (2 min 24 s)</strong></a> ·
  <a href="https://stellar.expert/explorer/testnet/contract/CA4IIB4EIYXCHWLMFLMYHYJBPUWVU7VJSMDVNIXNR2GUDLCBY42GH42R">See the contract on Stellar</a> ·
  <a href="docs/EVIDENCE.md">See every transaction</a>
</p>

**Asgard makes sure every stablecoin payment comes out of the right budget.** You write *"Pay Dev Freelance 200 USDC for the Project Alpha website"*. Asgard finds the budget that should pay, puts the money on hold so nobody else can promise it, and pays on Stellar once the financial manager has agreed. A smart contract holds the money and refuses any payment that breaks the rules.

It is for agencies, studios, NGOs and small teams that run several projects and pay people in stablecoins. It runs on Stellar Testnet. You can look around a demo workspace without signing in, or connect a wallet and open your own.

![Asgard's home page. One request is checked against three budgets, and only Project Alpha fits](docs/images/landing.webp)

## The problem

This wallet shows 9,000 USDC. Only 1,500 of it is free to spend.

![A 9,000 USDC balance: 4,000 is payroll, 2,500 is another client's project, 1,000 is already promised and 1,500 is free](docs/images/balance.webp)

Teams keep that split in a spreadsheet, and a spreadsheet cannot stop a payment. So a supplier gets paid out of payroll, or two people promise the same 1,500.

### What this looks like for an NGO

*An example, not a real organization.* An NGO keeps 40,000 USDC in one wallet:

| Money for | Amount | The donor's condition |
| --- | ---: | --- |
| Clean water | 30,000 | Only for drilling wells |
| School meals | 2,000 | Only for food and delivery |
| Staff salaries | 8,000 | Only for salaries |

The school meals truck breaks down, and the repair costs 5,000. The meals money cannot cover it, but the wallet shows 40,000, so a worried coordinator pays. Nobody stole anything. Still, at least 3,000 of the well money is gone.

Months later the water donor asks for a report. The NGO has broken the grant's conditions. It may have to pay the money back or lose the next grant, and a village waits longer for its well.

**With Asgard,** each grant is its own budget. The coordinator asks for 5,000 from School meals, and Asgard refuses because only 2,000 is there. The well money is never touched. The NGO finds out before the money leaves, while it can still ask a donor for help. When the report is due, every payment is already listed under the grant that paid for it, with a Stellar transaction to prove it.

Businesses face the same problem. An agency that covers one client's costs with another client's deposit, or with payroll, finds the gap only when that money is due.

## How Asgard solves it

<table>
  <tr>
    <td width="42%"><img src="docs/images/step-1.webp" alt="A written request, and the budget Asgard found for it"></td>
    <td><h3>1. Ask in plain words</h3>Say who to pay, how much and what for. Asgard checks every budget and shows why each one can or cannot pay. If something is missing or misspelt, it asks. It does not guess.</td>
  </tr>
  <tr>
    <td width="42%"><img src="docs/images/step-2.webp" alt="2,000 USDC held, with 18,000 still free to spend"></td>
    <td><h3>2. The money is held</h3>The amount is set aside on Stellar straight away, before anyone approves. Nobody else can promise the same money.</td>
  </tr>
  <tr>
    <td width="42%"><img src="docs/images/step-3.webp" alt="A payment approved and sent"></td>
    <td><h3>3. The financial manager approves</h3>They sign with their own Stellar wallet. The contract accepts nobody else, not even our server.</td>
  </tr>
  <tr>
    <td width="42%"><img src="docs/images/step-4.webp" alt="An 85 USDC payment paid by the agent, and a 900 USDC payment waiting for approval"></td>
    <td><h3>4. The agent handles small payments</h3>The manager can sign a limit in advance. The agent pays by itself inside that limit, and everything above it waits for approval.</td>
  </tr>
  <tr>
    <td width="42%"><img src="docs/images/step-5.webp" alt="A supplier invoice refused because payroll only pays salaries"></td>
    <td><h3>5. Wrong payments are refused</h3>If the named budget cannot pay, Asgard says why and stops. It never moves the cost to another project to make it fit.</td>
  </tr>
</table>

## Inside the app

**Overview** shows what is really free to spend, and takes a payment instruction in one line.

![Overview: total balance, money ready to spend, each budget and the safety rules](docs/images/overview.webp)

**Budgets** shows each budget's own limits, payees and locked backup amount. New budgets are funded only from unallocated money.

![Budgets: 500 USDC unallocated, three budgets, and the rules for Project Alpha](docs/images/budgets.webp)

| **Agent:** what it may pay, and the limits the manager signed | **Reports:** spending by budget and month, ready to download |
| --- | --- |
| ![The payment agent page](docs/images/agent.webp) | ![The reports page](docs/images/reports.webp) |

## What the contract guarantees

These rules are enforced on Stellar, not only in the app. If our server made a mistake, the contract would still refuse.

- **Budgets never take money from each other.** A new budget can only use unallocated money. If there is none, it waits until money is sent to the contract.
- **A budget pays only the people and types of spending chosen for it,** and never above its limit for one payment.
- **Only the financial manager's wallet can approve** a payment, change a budget, or set the agent's limits.
- **The agent cannot overspend.** Each limit covers one budget, with a maximum per payment, a total and an end date.
- **Backup amounts stay locked** until the financial manager signs to change them.

## Check it on Stellar

| What happened | Proof |
| --- | --- |
| The manager signed a limit for the agent: 500 USDC a payment, 7,000 in total | [Transaction](https://stellar.expert/explorer/testnet/tx/8df4459c146da69e07f48c7803d83179b99b1d18d945e1e51414aa05b6b60e19) |
| One instruction, two payments, two budgets: 200 USDC from Project Alpha and 50 from Project Beta | [First](https://stellar.expert/explorer/testnet/tx/ddc1f29eb2a8241c75a02b8bd0f3881c4b237c949ccff4dfdfca11d62687138a), [second](https://stellar.expert/explorer/testnet/tx/fb7f684e4d03a53048dd9e427c5dd1dafb914d9c354b8735d20e9bca88f71471) |
| The manager approved a payment with their wallet, and it was paid (on our previous contract) | [Approval](https://stellar.expert/explorer/testnet/tx/89e1448acecb1b0fcdd60133ae934b3b56df73dce3560e4e34dfc6abf14c3541), [payment](https://stellar.expert/explorer/testnet/tx/310723a97db2dc4d42f2c59b9fd2408ed16804f39c3a4fb175e7d768efbbf1ca) |
| The manager signed the update that keeps budgets separate | [Transaction](https://stellar.expert/explorer/testnet/tx/51107178ab361a74fb40a7d52bdffd65b2cb0d6dbb508e9843b981089764d48d) |

[Every payment, approval and upgrade is listed here](docs/EVIDENCE.md).

## Architecture

```mermaid
flowchart LR
    Team(["Team member"]) -->|"asks for a payment"| Web["Website<br/>Next.js"]
    Manager(["Financial manager<br/>own wallet"]) -->|"signs approvals<br/>and limits"| Web
    Web --> API["API<br/>Node.js, TypeScript"]
    API <-->|"words in,<br/>details out"| AI["Google Gemini<br/>reads the message"]
    API <--> DB[("PostgreSQL<br/>requests and history")]
    API -->|"holds and payments"| Contract["Treasury contract<br/>Rust, Soroban<br/>holds the money, checks the rules"]
    Contract -->|"USDC"| Payee(["Payee"])

    classDef person fill:#2a1b5c,stroke:#c0a0ff,color:#ffffff
    classDef chain fill:#0f4d3c,stroke:#5fe7ba,color:#ffffff
    class Team,Manager,Payee person
    class Contract chain
```

**What happens to one payment**

```mermaid
sequenceDiagram
    actor T as Team member
    participant A as Asgard
    participant C as Treasury contract
    actor M as Financial manager
    T->>A: Pay Dev Freelance 2,000 USDC for Project Alpha
    A->>A: Check every budget, pick Project Alpha
    A->>C: Hold 2,000 USDC
    C->>C: Check limit, payee, spending type and backup amount
    alt Inside a limit the manager signed
        A->>C: Pay as the agent
    else Everything else
        A->>M: Ask for approval
        M->>C: Approve, signed with their own wallet
        A->>C: Send the approved payment
    end
    C-->>A: Paid, with a Stellar transaction
```

**The AI is kept away from the money.** It only turns a sentence into details. Asgard checks that the payee and amount really appear in what you wrote, and ordinary code picks the budget, so the same request and balances always give the same answer.

| Who | Can | Cannot |
| --- | --- | --- |
| **Gemini** | Read the words of a request | Choose a budget, approve, or hold a key |
| **Asgard's server key** | Place holds, send approved payments, and pay inside a signed limit | Approve payments, or change budgets, payees or limits |
| **Financial manager's wallet** | Approve, set limits, and add or remove budgets and payees | Be replaced by the server: every change needs their signature |

**Where to look in the code**

| File or folder | What it does |
| --- | --- |
| [`contracts/treasury/src/lib.rs`](contracts/treasury/src/lib.rs) | Holds the money and enforces every rule |
| [`src/domain/allocation.ts`](src/domain/allocation.ts) | Picks the budget |
| [`src/domain/instruction.ts`](src/domain/instruction.ts) | Reads instructions and checks the AI's answer |
| [`src/services/`](src/services) | Payments, the agent, wallet-signed changes, and matching records with Stellar |
| [`web/app/`](web/app) | The website |

## Run it yourself

You need Node.js 22 or newer and Docker.

```bash
git clone https://github.com/EcstaceeLOR/Asgard.git && cd Asgard
cp .env.example .env
npm ci && npm --prefix web ci
docker compose up -d postgres
npm run db:migrate && npm run db:seed
```

Start the API and the website in two terminals, then open http://localhost:3000:

```bash
PORT=3001 npm run dev     # Windows PowerShell: $env:PORT=3001; npm run dev
npm run web:dev
```

Connect the [Varial](https://www.varialwallet.com) wallet (formerly Freighter) set to Testnet. On your computer, the first wallet to connect manages the demo workspace. Every other wallet opens a workspace of its own.

This runs everything except the on-chain steps, which stop with a clear message. To make real test payments, [deploy your own contract](docs/DEPLOYMENT.md). The AI is optional too: without a key, built-in rules read the instructions. [`.env.example`](.env.example) lists every setting.

### Tests

```bash
npm test                                       # budget choice, rules, instructions, sessions
ASGARD_INTEGRATION=1 npm run integration:test  # the API with PostgreSQL
npm run contract:test                          # the Soroban contract
```

Every pull request and version tag also [deploys Asgard from scratch on Testnet](https://github.com/EcstaceeLOR/Asgard/actions/workflows/deployment.yml) and makes real test payments. One integration test sends four requests at once for the same budget and checks that only one succeeds.

## What to know before trusting it

- **It is a Testnet demo.** The contract has not been audited, and the USDC is a test token we issued, not Circle's. Do not use it with real money.
- **The payees and the first three budgets are demo data.** The manager can add and remove both in the app.
- **The manager's wallet can update the contract's code,** so whoever controls it can change every rule. No other key can.
- **The agent and the server share one key.** The contract limits what that key can do.
- **The AI is on a free Gemini plan.** When it is busy, built-in rules take over and need plainer wording. Google may use messages, and the names of payees, budgets and spending types, to improve its products.
- **If the network fails while a payment is being sent,** it can stay "not confirmed". The money stays on hold until someone checks it.
- **The demo workspace is public and view only.** Anyone can see its balances and history. Only its financial manager can change it.
- **Your own workspace is separate.** It has its own Stellar contract, which only your wallet manages, and the app shows its records only to you. Like everything on Stellar, the contract itself is public. Its test USDC is issued by our server and has no value.
- **Only Varial is supported,** because the financial manager must be able to sign budgets and approvals.

## The Sustainable Development Goals it supports

| Goal | How Asgard helps |
| --- | --- |
| **[16: Peace, justice and strong institutions](https://sdgs.un.org/goals/goal16)** (targets 16.5 and 16.6) | Money set aside for one purpose cannot quietly be spent on another. Every payment has an approval or a signed limit behind it, and a public record that anyone can check. |
| **[17: Partnerships for the goals](https://sdgs.un.org/goals/goal17)** (target 17.3) | Donors can see which grant paid for what. That makes it easier to trust an organization with more funding. |
| **[8: Decent work and economic growth](https://sdgs.un.org/goals/goal8)** (target 8.3) | Small organizations get spending controls without a finance department. Payroll stays in its own budget, so other bills cannot use up salaries. |

Asgard is an early version, so this is what it is built to support, not impact we have measured.

## License

[Apache 2.0](LICENSE)
