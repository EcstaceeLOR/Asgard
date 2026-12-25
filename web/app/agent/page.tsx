"use client";

import { Bot, CheckCircle2, CircleAlert, Clock3, ExternalLink, HelpCircle, Loader2, Send, XCircle } from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { AgentReply, AgentStatus, TreasuryOverview, apiGet, apiPost, formatMoney, getErrorMessage } from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import { ErrorPanel, Header, LoadingPanel } from "../components";
import { AppShell } from "../navigation";
import { AgentLimits } from "./limits";

const examples = [
  "Pay Dev Freelance 2 USDC for the Project Alpha website",
  "Pay Pixel Hub 3 USDC for logo design and Cloud Stack 2 USDC for hosting",
  "Pay Dev Freelance 5 USDC",
];

const outcomes = {
  paid: { label: "Paid", icon: CheckCircle2, tone: "good" },
  needs_approval: { label: "Waiting for approval", icon: Clock3, tone: "wait" },
  refused: { label: "Refused", icon: XCircle, tone: "bad" },
  unconfirmed: { label: "Sent, not confirmed yet", icon: Clock3, tone: "wait" },
} as const;

type Turn = { from: "you"; text: string } | { from: "agent"; reply: AgentReply };

export default function AgentPage() {
  const { actorId, role, connectWallet } = useWorkspace();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  /** Messages that still need a detail. The next answer is added to them. */
  const [open, setOpen] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [treasury, agent] = await Promise.all([apiGet<TreasuryOverview>("/api/v1/treasury"), apiGet<AgentStatus>("/api/v1/agent")]);
      setOverview(treasury);
      setStatus(agent);
      setLoadError(null);
    } catch (reason) {
      setLoadError(getErrorMessage(reason, "Could not load the agent"));
    }
  }

  useEffect(() => { void load(); }, []);

  async function send(event: FormEvent) {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    const messages = [...open, message];
    setBusy(true);
    setError(null);
    setText("");
    setTurns((current) => [...current, { from: "you", text: message }]);
    try {
      const reply = await apiPost<AgentReply>("/api/v1/agent/instructions", { instructionId: crypto.randomUUID(), messages });
      setTurns((current) => [...current, { from: "agent", reply }]);
      setOpen(reply.kind === "question" && !reply.restart ? messages : []);
      if (reply.kind === "result") {
        window.dispatchEvent(new CustomEvent("asgard:data-changed"));
        void load();
      }
    } catch (reason) {
      // The instruction may already have been carried out, so it is not put back for resending.
      setError(`${getErrorMessage(reason, "The agent could not answer")} Check History before sending this again.`);
      setOpen([]);
    } finally {
      setBusy(false);
    }
  }

  const header = <Header eyebrow="Asgard / Agent" title="Payment agent" subtitle="Tell it who to pay, how much and what for. It finds the right budget and holds the money." />;
  if (loadError) return <AppShell>{header}<ErrorPanel message={loadError} onRetry={() => void load()} /></AppShell>;
  if (!overview || !status) return <AppShell>{header}<LoadingPanel label="Loading the agent…" /></AppShell>;
  const { code, decimals } = overview.asset;

  return (
    <AppShell>
      {header}
      <div className="workflow-layout">
        <section className="panel panel-pad agent-chat">
          <div className="agent-turns" aria-live="polite">
            {turns.length === 0 && (
              <div className="agent-start">
                <p>Try one of these, or write your own.</p>
                {examples.map((example) => (
                  <button type="button" key={example} onClick={() => setText(example)}>{example}</button>
                ))}
              </div>
            )}
            {turns.map((turn, index) => turn.from === "you" ? (
              <p className="agent-you" key={index}>{turn.text}</p>
            ) : turn.reply.kind === "question" ? (
              <p className="agent-ask" key={index}><HelpCircle size={18} aria-hidden="true" /><span>{turn.reply.question}</span></p>
            ) : (
              <div className="agent-results" key={index}>
                {turn.reply.payments.map((payment) => {
                  const { label, icon: Icon, tone } = outcomes[payment.outcome];
                  return (
                    <article key={payment.paymentRequestId} className={`agent-result ${tone}`}>
                      <h3><Icon size={18} aria-hidden="true" />{label}</h3>
                      <p className="agent-sum"><strong>{formatMoney(payment.amount, decimals, code)}</strong> to {payment.recipient}</p>
                      <p>{payment.budget ? `Budget: ${payment.budget}` : "No budget"} · {payment.category}</p>
                      <p>{payment.explanation}</p>
                      {payment.selection && (
                        <details>
                          <summary>Why this budget?</summary>
                          <p>{payment.selection.reason}</p>
                          <ul>
                            {payment.selection.considered.map((item) => (
                              <li key={item.allocationId}>{item.name}: {item.eligible ? "could pay" : item.reasons.join(" ")}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {payment.explorerUrl && <a href={payment.explorerUrl} target="_blank" rel="noreferrer">See it on Stellar <ExternalLink size={14} aria-hidden="true" /></a>}
                      {payment.outcome === "needs_approval" && role === "admin" && <Link href="/approvals">Review and approve</Link>}
                    </article>
                  );
                })}
              </div>
            ))}
            {busy && <p className="agent-ask"><Loader2 size={18} className="spin" aria-hidden="true" /><span>Reading it, checking budgets and holding the money. This can take up to 30 seconds.</span></p>}
          </div>
          {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
          {actorId ? (
            <form className="agent-form" onSubmit={send}>
              <label className="field">
                <span>{open.length ? "Your answer" : "Your instruction"}</span>
                <textarea
                  className="input textarea" rows={2} maxLength={500} value={text} disabled={busy}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
                />
              </label>
              <div className="action-row">
                <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}><Send size={15} aria-hidden="true" />Send</button>
                {open.length > 0 && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setOpen([])}>Start over</button>}
              </div>
            </form>
          ) : (
            <div className="action-row"><button type="button" className="btn btn-primary" onClick={connectWallet}>Connect your wallet to give instructions</button></div>
          )}
          <p className="responsive-note agent-reader">
            <Bot size={15} aria-hidden="true" />
            {status.reader === "model"
              ? "An AI model reads your words. Asgard checks its reading against what you wrote, and fixed rules choose the budget."
              : "No AI model is connected, so built-in rules read your words. Name the payee, the amount and the type of work."}
          </p>
        </section>
        <AgentLimits status={status} overview={overview} onChanged={load} />
      </div>
    </AppShell>
  );
}
