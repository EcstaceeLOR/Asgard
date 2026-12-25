"use client";

import { CheckCircle2, Clock3, ExternalLink, HelpCircle, Loader2, XCircle } from "lucide-react";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { AgentReply, apiPost, formatMoney, getErrorMessage } from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";

const outcomes = {
  paid: { label: "Paid", icon: CheckCircle2, tone: "good" },
  needs_approval: { label: "Waiting for approval", icon: Clock3, tone: "wait" },
  refused: { label: "Refused", icon: XCircle, tone: "bad" },
  unconfirmed: { label: "Sent, not confirmed yet", icon: Clock3, tone: "wait" },
} as const;

type Turn = { from: "you"; text: string } | { from: "agent"; reply: AgentReply };

/** One conversation with the payment agent, shared by the Agent page and the Overview prompt. */
export function useAgentConversation(onResult: () => void) {
  const [turns, setTurns] = useState<Turn[]>([]);
  /** Messages that still need a detail. The next answer is added to them. */
  const [open, setOpen] = useState<string[]>([]);
  /** The payee the last question was about, when there are several payments. */
  const [about, setAbout] = useState<string | null>(null);
  /** Payees still waiting, when the other payments in the message were already carried out. */
  const [only, setOnly] = useState<string[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(event: FormEvent) {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    const messages = [...open, open.length > 0 && about ? `${about}: ${message}` : message];
    setBusy(true);
    setError(null);
    setText("");
    setTurns((current) => [...current, { from: "you", text: message }]);
    try {
      const reply = await apiPost<AgentReply>("/api/v1/agent/instructions", { instructionId: crypto.randomUUID(), messages, ...(open.length > 0 && only ? { only } : {}) });
      setTurns((current) => [...current, { from: "agent", reply }]);
      if (reply.kind === "question") {
        setOpen(reply.restart ? [] : messages);
        setAbout(reply.about ?? null);
        if (open.length === 0 || reply.restart) setOnly(null);
      } else {
        setOpen(reply.remaining ? [reply.remaining.message] : []);
        setAbout(reply.remaining?.about ?? null);
        setOnly(reply.remaining?.recipientIds ?? null);
      }
      if (reply.kind === "result") {
        window.dispatchEvent(new CustomEvent("asgard:data-changed"));
        onResult();
      }
    } catch (reason) {
      // The instruction may already have been carried out, so it is not put back for resending.
      setError(`${getErrorMessage(reason, "The agent could not answer")} Check History before sending this again.`);
      setOpen([]);
    } finally {
      setBusy(false);
    }
  }

  function clear() {
    setTurns([]);
    setOpen([]);
    setError(null);
  }

  return { turns, answering: open.length > 0, text, setText, busy, error, send, clear, startOver: () => setOpen([]) };
}

export type AgentConversation = ReturnType<typeof useAgentConversation>;

export function AgentTurns({ conversation, asset }: { conversation: AgentConversation; asset: { code: string; decimals: number } }) {
  const { role } = useWorkspace();
  const { turns, busy } = conversation;
  const { code, decimals } = asset;
  return (
    <>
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
          {turn.reply.remaining && (
            <p className="agent-ask"><HelpCircle size={18} aria-hidden="true" /><span>{turn.reply.remaining.question}</span></p>
          )}
        </div>
      ))}
      {busy && <p className="agent-ask"><Loader2 size={18} className="spin" aria-hidden="true" /><span>Reading it, checking budgets and holding the money. This can take up to 30 seconds.</span></p>}
    </>
  );
}
