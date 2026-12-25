"use client";

import { Bot, CircleAlert, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { AgentStatus, TreasuryOverview, apiGet, getErrorMessage } from "../../lib/api";
import { useSpeech } from "../../lib/speech";
import { useWorkspace } from "../../lib/workspace";
import { ErrorPanel, Header, LoadingPanel } from "../components";
import { AppShell } from "../navigation";
import { AgentTurns, useAgentConversation } from "./conversation";
import { AgentLimits } from "./limits";
import { VoiceButton, VoiceStatus } from "./voice";

const examples = [
  "Pay Dev Freelance 2 USDC for the Project Alpha website",
  "Pay Pixel Hub 3 USDC for logo design and Cloud Stack 2 USDC for hosting",
  "Pay Dev Freelance 5 USDC",
];

export default function AgentPage() {
  const { actorId, connectWallet } = useWorkspace();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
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

  const conversation = useAgentConversation(() => void load());
  const { turns, answering, text, setText, busy, error, send, startOver } = conversation;
  const speech = useSpeech(text, setText);

  const header = <Header eyebrow="Asgard / Agent" title="Payment agent" subtitle="Tell it who to pay, how much and what for. It finds the right budget and holds the money." />;
  if (loadError) return <AppShell>{header}<ErrorPanel message={loadError} onRetry={() => void load()} /></AppShell>;
  if (!overview || !status) return <AppShell>{header}<LoadingPanel label="Loading the agent…" /></AppShell>;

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
            <AgentTurns conversation={conversation} asset={overview.asset} />
          </div>
          {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
          {actorId ? (
            <form className="agent-form" onSubmit={send}>
              <label className="field">
                <span>{answering ? "Your answer" : "Your instruction"}</span>
                <textarea
                  className="input textarea" rows={2} maxLength={500} value={text} disabled={busy} readOnly={speech.listening}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
                />
              </label>
              <div className="action-row">
                <button type="submit" className="btn btn-primary" disabled={busy || speech.listening || !text.trim()}><Send size={15} aria-hidden="true" />Send</button>
                <VoiceButton speech={speech} disabled={busy} />
                {answering && <button type="button" className="btn btn-ghost" disabled={busy} onClick={startOver}>Start over</button>}
              </div>
              <VoiceStatus speech={speech} />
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
