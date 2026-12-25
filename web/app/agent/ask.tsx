"use client";

import { ArrowUp, CircleAlert, X } from "lucide-react";
import { FormEvent, useEffect, useRef } from "react";
import { useWorkspace } from "../../lib/workspace";
import { AsgardMark } from "../brand";
import { useSpeech } from "../../lib/speech";
import { AgentTurns, useAgentConversation } from "./conversation";
import { VoiceButton, VoiceStatus } from "./voice";

/** The payment agent as a single line on Overview. The answer appears right under it. */
export function AskAsgard({ asset, onResult }: { asset: { code: string; decimals: number } | null; onResult: () => void }) {
  const { actorId, connectWallet } = useWorkspace();
  const conversation = useAgentConversation(onResult);
  const { turns, answering, text, setText, busy, error, send, clear } = conversation;
  const speech = useSpeech(text, setText);

  const box = useRef<HTMLTextAreaElement>(null);

  // Grow with the text, so every word and the amount can be checked before sending.
  useEffect(() => {
    if (!box.current) return;
    box.current.style.height = "auto";
    box.current.style.height = `${box.current.scrollHeight}px`;
  }, [text]);

  function submit(event: FormEvent) {
    if (actorId) return void send(event);
    // The text stays in the box, ready to send once they are signed in.
    event.preventDefault();
    connectWallet();
  }

  return (
    <section className="ask-asgard" aria-label="Payment agent">
      <form onSubmit={submit}>
        <label htmlFor="ask-asgard">Ask Asgard to initiate and complete a payment</label>
        <div className="ask-bar">
          <AsgardMark size={24} />
          <textarea
            ref={box} id="ask-asgard" rows={1} autoComplete="off" maxLength={500} value={text} disabled={busy || !asset} readOnly={speech.listening}
            placeholder={speech.listening ? "Listening…" : answering ? "Type your answer" : "Pay Dev Freelance 2 USDC for the Alpha website"}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
          />
          <VoiceButton speech={speech} disabled={busy || !asset} />
          <button type="submit" aria-label={actorId ? "Send" : "Connect wallet to send"} disabled={busy || !asset || speech.listening || !text.trim()}>
            <ArrowUp size={18} aria-hidden="true" />
          </button>
        </div>
        <VoiceStatus speech={speech} />
      </form>
      {asset && (turns.length > 0 || error) && (
        <div className="ask-answer">
          <div className="agent-turns" aria-live="polite"><AgentTurns conversation={conversation} asset={asset} /></div>
          {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
          {!busy && <button type="button" className="btn btn-ghost btn-small" onClick={clear}><X size={14} aria-hidden="true" />Clear</button>}
        </div>
      )}
    </section>
  );
}
