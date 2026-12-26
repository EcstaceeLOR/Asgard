import { ArrowRight, ArrowUpRight, Check, LockKeyhole, X } from "lucide-react";
import Link from "next/link";
import { WalletControl } from "../lib/workspace";
import { AsgardMark } from "./brand";
import { Showcase } from "./showcase";

const explorer = "https://stellar.expert/explorer/testnet";
const repository = "https://github.com/EcstaceeLOR/Asgard";

const considered = [
  { name: "Project Alpha", amount: "20,000", size: 100, reason: "Named in the request, and allows development work", chosen: true },
  { name: "Project Beta", amount: "15,000", size: 75, reason: "Has the money, but this is not Beta's expense", chosen: false },
  { name: "Payroll Reserve", amount: "12,000", size: 60, reason: "Kept for salaries and benefits", chosen: false },
];

const balance = [
  { label: "Payroll", amount: "4,000", share: 4, tone: "payroll" },
  { label: "Another client's project", amount: "2,500", share: 2.5, tone: "client" },
  { label: "Already promised", amount: "1,000", share: 1, tone: "promised" },
  { label: "Free to spend", amount: "1,500", share: 1.5, tone: "free" },
];

const steps = [
  { title: "Someone asks for a payment", text: "They write it in plain words to the payment agent, or fill in a form. If a detail is missing, the agent asks." },
  { title: "Asgard finds the right budget", text: "It checks every budget against your rules and shows why each one can or cannot pay." },
  { title: "The money is held", text: "The amount is set aside on Stellar straight away, so nobody else can promise the same funds." },
  { title: "The financial manager decides", text: "They approve with their own wallet, or sign a small limit in advance that lets the agent pay. A Stellar smart contract checks both." },
];

const refusals = [
  { title: "Charging the wrong project", text: "If a request names Project Beta and Beta cannot pay, it is refused. Asgard never moves the cost to another project to make it fit." },
  { title: "Dipping into payroll", text: "Payroll is its own budget with its own allowed expenses. A supplier invoice cannot use it, however urgent it is." },
  { title: "Promising the same money twice", text: "When two people ask for the last 3,000 at the same moment, one request gets the hold and the other is refused." },
  { title: "Paying without approval", text: "Only the financial manager's wallet can approve. The agent pays alone only inside a limit they signed, and the contract refuses anything above it." },
];

const proof = [
  { title: "The contract that holds the funds", text: "It keeps its own copy of every budget limit and refuses payments that break one.", href: `${explorer}/contract/CA4IIB4EIYXCHWLMFLMYHYJBPUWVU7VJSMDVNIXNR2GUDLCBY42GH42R` },
  { title: "A payment the manager approved", text: "Signed with the manager's own wallet, on a test copy of the contract.", href: `${explorer}/tx/c90e5e0fe2c2b8e0eb4aaa65768fcc18f43d83196472b91e39fbe6ff9a47e8ce` },
  { title: "A payment the agent made", text: "Sent inside a limit the manager had signed, on the same test copy.", href: `${explorer}/tx/6fb81ea2aa25e6b64aeb73592043961cbe8ce16ce8e7ed163b7a3bf9f8b05565` },
];

export default function HomePage() {
  return (
    <div className="lp">
      <header className="lp-nav">
        <Link href="/" className="lp-brand" aria-label="Asgard home">
          <AsgardMark size={40} />
          <strong>Asgard</strong>
        </Link>
        <nav aria-label="On this page">
          <a href="#how-it-works">How it works</a>
          <a href="#refuses">What it stops</a>
          <a href="#proof">Proof</a>
        </nav>
        <WalletControl compact />
      </header>

      <main>
        <section className="lp-hero">
          <div>
            <h1 className="lp-lines">
              <span>Every payment.</span> <span>The right budget.</span> <span>The right approval.</span>
            </h1>
            <p className="lp-lead">
              Asgard is for small teams that pay people in stablecoins. It works out which budget should cover
              each payment, holds the money so it cannot be promised twice, and pays on Stellar once your
              financial manager approves.
            </p>
            <div className="lp-actions">
              <Link href="/enter" className="btn btn-primary btn-large">
                Enter the workspace <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <a href="#how-it-works" className="btn btn-secondary btn-large">See how it works</a>
            </div>
            <p className="lp-small">Look around the demo without signing in, or open a workspace of your own with free test money. Everything runs on Stellar&apos;s test network, so no real money is involved.</p>
          </div>

          <figure className="lp-example">
            <figcaption className="lp-request">
              <span>Example request</span>
              <p>Pay Dev Freelance <strong>2,000 USDC</strong> for Project Alpha website development</p>
            </figcaption>
            <ul>
              {considered.map((item) => (
                <li key={item.name} className={item.chosen ? "chosen" : undefined}>
                  <span className="lp-verdict">{item.chosen ? <Check size={17} strokeWidth={3} aria-label="Chosen" /> : <X size={15} aria-label="Not used" />}</span>
                  <span className="lp-reason"><strong>{item.name}</strong><small>{item.reason}</small></span>
                  <span className="lp-amount"><strong>{item.amount}</strong> <small>available</small></span>
                  {/* Budget sizes to scale. The bright part of the chosen one is the 2,000 on hold. */}
                  <span className="lp-size" aria-hidden="true"><i style={{ width: `${item.size}%` }} /></span>
                </li>
              ))}
            </ul>
            <p className="lp-held"><span><LockKeyhole size={17} aria-hidden="true" /></span> 2,000 USDC held from Project Alpha, waiting for approval</p>
          </figure>
        </section>

        <section className="lp-section">
          <div className="lp-intro">
            <h2>A wallet with 9,000 USDC rarely has 9,000 to spend</h2>
            <p className="lp-lead">
              Some of it is payroll. Some belongs to a client. Some was promised yesterday. A wallet shows one number,
              and the spreadsheet that explains it cannot stop a payment. Asgard keeps each part separate.
            </p>
          </div>
          <ul className="lp-balance" aria-label="Example of how a 9,000 USDC balance divides up">
            {balance.map((part) => (
              <li key={part.label} className={part.tone} style={{ flexGrow: part.share }}>
                <strong>{part.amount}</strong><span>{part.label}</span>
              </li>
            ))}
          </ul>
        </section>

        <Showcase />

        <section className="lp-section" id="how-it-works">
          <h2>From request to payment</h2>
          <ol className="lp-steps">
            {steps.map((step) => <li key={step.title}><h3>{step.title}</h3><p>{step.text}</p></li>)}
          </ol>
        </section>

        <section className="lp-section" id="refuses">
          <h2>What Asgard will not let happen</h2>
          <div className="lp-refusals">
            {refusals.map((item) => <div key={item.title}><h3>{item.title}</h3><p>{item.text}</p></div>)}
          </div>
        </section>

        <section className="lp-section lp-proof" id="proof">
          <div>
            <h2>Check it yourself on Stellar</h2>
            <p className="lp-lead">These links open a public Stellar explorer, outside Asgard. They show our contract, a payment approved by a wallet, and one made by the agent.</p>
          </div>
          <ul>
            {proof.map((item) => (
              <li key={item.href}>
                <a href={item.href} target="_blank" rel="noreferrer">
                  <span><strong>{item.title}</strong><small>{item.text}</small></span>
                  <ArrowUpRight size={18} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="lp-section lp-close">
          <h2>Try it with a test wallet</h2>
          <p className="lp-lead">
            Connect a Stellar wallet set to Testnet, name your company and get free test money. Then create budgets, add
            payees and approve payments yourself. Signing in never moves money or asks for your secret key.
          </p>
          <Link href="/enter" className="btn btn-primary btn-large">Enter the workspace <ArrowRight size={17} aria-hidden="true" /></Link>
        </section>
      </main>

      <footer className="lp-footer">
        <span>Asgard is an early version on Stellar Testnet. The contract has not been audited, so do not use it with real money.</span>
        <a href={repository} target="_blank" rel="noreferrer">Source code</a>
      </footer>
    </div>
  );
}
