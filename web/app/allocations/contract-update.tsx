"use client";

import { CircleAlert, Loader2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { getErrorMessage } from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import type { Done } from "./dialog";

/** Newer contract code only takes effect once the financial manager signs it. */
export function ContractUpdate({ onDone }: { onDone: (done: Done) => void }) {
  const { signManagerAction } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sign() {
    setBusy(true);
    setError(null);
    try {
      const { transactionHash } = await signManagerAction({ type: "upgrade_contract" });
      onDone({ message: "Your contract is up to date. Budgets can no longer take money from each other.", transactionHash });
    } catch (reason) {
      setError(getErrorMessage(reason, "The update was not signed"));
      setBusy(false);
    }
  }

  return (
    <section className="panel panel-pad contract-update">
      <span className="panel-glyph panel-glyph-mint"><ShieldCheck size={20} aria-hidden="true" /></span>
      <div>
        <h2>Sign once to keep your budgets apart</h2>
        <p>
          This updates your Stellar contract so that no budget can ever take money from another one. New money goes to
          your total balance first, and you choose which budget gets it. Your money and budgets stay as they are.
        </p>
        {error && <div className="inline-error" role="alert"><CircleAlert size={16} aria-hidden="true" /><span>{error}</span></div>}
      </div>
      <button type="button" className="btn btn-primary" onClick={() => void sign()} disabled={busy}>
        {busy && <Loader2 size={16} className="spin" aria-hidden="true" />}{busy ? "Waiting for your wallet…" : "Sign the update"}
      </button>
    </section>
  );
}
