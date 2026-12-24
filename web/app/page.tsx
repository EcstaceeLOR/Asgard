import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  FileText,
  LayoutDashboard,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { WalletControl } from "../lib/workspace";
import { AsgardMark, RidgeArt } from "./brand";

const steps = [
  {
    number: "1",
    title: "Make a budget",
    text: "Choose a name and an amount for each team or project, like payroll, design, or operations.",
  },
  {
    number: "2",
    title: "Check every payment",
    text: "Send a payment request. Asgard checks it against your rules and tells you in plain words if something is missing.",
  },
  {
    number: "3",
    title: "Approve and track",
    text: "A second person can say yes to larger payments. Then you can see what was paid and download a report.",
  },
];

const shortcuts = [
  { href: "/dashboard", label: "Overview", text: "See your budgets and money at a glance.", icon: LayoutDashboard },
  { href: "/payments", label: "Make a payment", text: "Fill in a simple form to request a payment.", icon: FileText },
  { href: "/approvals", label: "Approve payments", text: "Say yes or no to payments that need your OK.", icon: CheckCircle2 },
  { href: "/reports", label: "Reports", text: "View and download a summary for your records.", icon: BarChart3 },
];

export default function HomePage() {
  return (
    <div className="landing">
      <header className="landing-nav">
        <Link href="/" className="landing-brand" aria-label="Asgard home">
          <AsgardMark size={42} />
          <span>
            <strong>Asgard</strong>
            <small>Treasury made simple</small>
          </span>
        </Link>
        <div className="landing-nav-actions">
          <Link href="/dashboard" className="btn btn-ghost landing-open-link">Open workspace</Link>
          <WalletControl compact />
        </div>
      </header>

      <main>
        <section className="landing-hero">
          <div className="landing-hero-copy">
            <div className="eyebrow">Simple money control for Stellar</div>
            <h1>Keep your team&apos;s spending clear and safe.</h1>
            <p className="landing-lead">
              Asgard helps you set budgets, check payments, and see where money goes. It runs on Stellar,
              but you do not need to know how crypto works to use it.
            </p>
            <div className="landing-actions">
              <Link href="/dashboard" className="btn btn-primary btn-large">
                Open workspace <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <a href="#how-it-works" className="btn btn-secondary btn-large">See how it works</a>
            </div>
            <p className="landing-note">
              <ShieldCheck size={15} aria-hidden="true" />
              Asgard never asks for your secret key. You only share your public wallet address.
            </p>
          </div>

          <div className="landing-hero-art" aria-hidden="true">
            <RidgeArt className="landing-ridge" />
            <div className="landing-art-inner">
              <span className="landing-art-mark"><AsgardMark size={72} /></span>
              <div className="landing-art-labels">
                <span><Wallet size={15} /> Budgets</span>
                <span><FileText size={15} /> Payments</span>
                <span><ShieldCheck size={15} /> Approvals</span>
                <span><BarChart3 size={15} /> Reports</span>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-section" id="how-it-works">
          <div className="landing-section-head">
            <div className="eyebrow eyebrow-mint">How it works</div>
            <h2>Three simple steps</h2>
            <p>If you can use online banking, you can use Asgard.</p>
          </div>
          <div className="landing-steps">
            {steps.map((step) => (
              <article className="panel landing-card" key={step.number}>
                <span className="landing-step">{step.number}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-section landing-split">
          <div>
            <div className="eyebrow eyebrow-mint">What you can do</div>
            <h2>Everything in one easy place</h2>
            <p className="landing-lead">
              No long menus and no confusing charts. Each page does one clear job and uses plain English.
            </p>
            <ul className="landing-list">
              <li><CheckCircle2 size={16} aria-hidden="true" /> See how much is left in each budget.</li>
              <li><CheckCircle2 size={16} aria-hidden="true" /> Ask for a payment and get an instant rule check.</li>
              <li><CheckCircle2 size={16} aria-hidden="true" /> Approve payments and keep a full history.</li>
              <li><CheckCircle2 size={16} aria-hidden="true" /> Download simple reports when you need them.</li>
            </ul>
          </div>
          <div className="panel panel-pad landing-shortcuts">
            {shortcuts.map(({ href, label, text, icon: Icon }) => (
              <Link href={href} className="landing-shortcut" key={href}>
                <span className="landing-shortcut-icon"><Icon size={19} aria-hidden="true" /></span>
                <span>
                  <strong>{label}</strong>
                  <small>{text}</small>
                </span>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ))}
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <span>Asgard · Built on Stellar</span>
        <span>Simple tools for careful spending.</span>
      </footer>
    </div>
  );
}
