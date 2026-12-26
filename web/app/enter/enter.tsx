"use client";

import { ArrowLeft, ArrowRight, Building2, Check, CircleAlert, Eye, Loader2, Wallet } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiGet, apiPost, getErrorMessage, type WorkspaceStatus } from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import { AsgardMark } from "../brand";

const CHECK_EVERY_MS = 2_500;

/** The one way in: look around the demo, or open a workspace of your own. */
export function EnterWorkspace() {
  const { hydrated, enterDemo } = useWorkspace();
  const [own, setOwn] = useState(false);

  useEffect(() => {
    setOwn(new URLSearchParams(window.location.search).has("own"));
  }, []);

  return (
    <div className="enter">
      <header>
        <Link href="/" className="lp-brand" aria-label="Asgard home"><AsgardMark size={40} /><strong>Asgard</strong></Link>
      </header>
      <main>
        {own ? <OwnWorkspace onBack={() => setOwn(false)} /> : (
          <>
            <h1>Which workspace do you want to enter?</h1>
            <div className="enter-choices">
              <button type="button" className="enter-own" onClick={() => setOwn(true)} disabled={!hydrated}>
                <span className="enter-icon"><Building2 size={24} aria-hidden="true" /></span>
                <strong>Your own workspace</strong>
                <span>Name your company, get free test money, and create budgets, add payees and make payments yourself.</span>
                <em>Full access with your Stellar wallet <ArrowRight size={16} aria-hidden="true" /></em>
              </button>
              <button type="button" onClick={enterDemo} disabled={!hydrated}>
                <span className="enter-icon"><Eye size={24} aria-hidden="true" /></span>
                <strong>Demo workspace</strong>
                <span>Look around a company that already has budgets, payees and payments. You can see everything but change nothing.</span>
                <em>View only, no wallet needed <ArrowRight size={16} aria-hidden="true" /></em>
              </button>
            </div>
            <p className="enter-note">Both run on Stellar&apos;s test network, so no real money is involved. You can switch between them at any time.</p>
          </>
        )}
      </main>
    </div>
  );
}

function OwnWorkspace({ onBack }: { onBack: () => void }) {
  const { hydrated, signedIn, connecting, connectWallet, disconnectWallet, enterOwn } = useWorkspace();
  const [workspace, setWorkspace] = useState<WorkspaceStatus | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const receive = useCallback((status: WorkspaceStatus) => {
    setWorkspace(status);
    setError(null);
    setName((typed) => typed || status.name);
    if (status.state === "ready") enterOwn(status.name);
  }, [enterOwn]);

  useEffect(() => {
    if (!signedIn) {
      setWorkspace(null);
      return;
    }
    let stopped = false;
    let timer: number | undefined;
    const check = () => apiGet<WorkspaceStatus>("/api/v1/workspace")
      .then((status) => {
        if (stopped) return;
        receive(status);
        if (status.state === "setting_up") timer = window.setTimeout(check, CHECK_EVERY_MS);
      })
      .catch((reason: unknown) => {
        if (stopped) return;
        setError(getErrorMessage(reason, "We could not reach your workspace"));
        timer = window.setTimeout(check, CHECK_EVERY_MS * 2);
      });
    void check();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // Checking starts again once a name has been sent.
  }, [signedIn, receive, workspace?.state === "setting_up"]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      receive(await apiPost<WorkspaceStatus>("/api/v1/workspace", { name: name.trim() }));
    } catch (reason) {
      setError(getErrorMessage(reason, "Your workspace could not be opened"));
    } finally {
      setBusy(false);
    }
  }

  const state = workspace?.state;
  const step = !signedIn ? 1 : state === "setting_up" || state === "ready" ? 3 : 2;
  const loading = !hydrated || (signedIn && !workspace && !error);

  return (
    <section className="enter-card">
      <button type="button" className="enter-back" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />Back</button>
      <h1>Your own workspace</h1>
      <ol className="enter-steps">
        {["Connect your wallet", "Name your company", "Set up on Stellar"].map((label, index) => (
          <li key={label} className={index + 1 < step ? "done" : undefined} aria-current={index + 1 === step ? "step" : undefined}>
            <span>{index + 1 < step ? <Check size={14} strokeWidth={3} aria-label="Done" /> : index + 1}</span>{label}
          </li>
        ))}
      </ol>

      {loading ? (
        <p className="enter-waiting" role="status"><Loader2 size={18} className="spin" aria-hidden="true" />Opening your workspace…</p>
      ) : !signedIn ? (
        <>
          <p>Your wallet is your way in, and it makes you the financial manager of your workspace. You need Varial (formerly Freighter), a free browser extension, on a computer and set to the test network.</p>
          <p>You sign a short login message. It costs nothing and cannot move money.</p>
          <button type="button" className="btn btn-primary btn-large" onClick={connectWallet} disabled={connecting}>
            {connecting ? <Loader2 size={17} className="spin" aria-hidden="true" /> : <Wallet size={17} aria-hidden="true" />}
            {connecting ? "Waiting for your wallet…" : "Connect wallet"}
          </button>
        </>
      ) : state === "setting_up" || state === "ready" ? (
        <div role="status">
          <p className="enter-waiting"><Loader2 size={18} className="spin" aria-hidden="true" />{state === "ready" ? "Ready. Opening it now…" : `Setting up ${workspace?.name}…`}</p>
          <p>We are creating a Stellar contract that only your wallet can manage. This usually takes under a minute.</p>
        </div>
      ) : workspace && (
        <form onSubmit={(event) => void create(event)}>
          {state === "failed" && !error && (
            <div className="inline-error" role="alert"><CircleAlert size={16} aria-hidden="true" /><span>The setup did not finish. Nothing was lost, so please try again.</span></div>
          )}
          <label className="field"><span>Company name</span>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={64} placeholder="For example, Arcadia Labs" autoComplete="organization" autoFocus required />
          </label>
          <button type="submit" className="btn btn-primary btn-large" disabled={busy || name.trim().length < 2}>
            {busy && <Loader2 size={17} className="spin" aria-hidden="true" />}{state === "failed" ? "Try again" : "Create my workspace"}
          </button>
        </form>
      )}
      {error && <div className="inline-error" role="alert"><CircleAlert size={16} aria-hidden="true" /><span>{error}</span></div>}
      {signedIn && state !== "setting_up" && state !== "ready" && (
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void disconnectWallet()}>Use a different wallet</button>
      )}
    </section>
  );
}
