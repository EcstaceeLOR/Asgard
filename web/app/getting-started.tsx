"use client";

import { Check, CircleAlert, Coins, Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { apiPost, asBigInt, formatMoney, getErrorMessage, type Directory, type TreasuryOverview } from "../lib/api";
import { useWorkspace } from "../lib/workspace";

/** Adds free test money, which arrives as money no budget has claimed. */
export function TestMoneyButton({ asset, small = false, onAdded }: { asset: TreasuryOverview["asset"]; small?: boolean; onAdded: () => void }) {
  const { workspace, refreshWorkspace } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!workspace?.testMoney?.timesLeft) return null;

  async function add() {
    setBusy(true);
    setError(null);
    try {
      await apiPost("/api/v1/workspace/test-money", {});
      await refreshWorkspace();
      onAdded();
    } catch (reason) {
      setError(getErrorMessage(reason, "The test money did not arrive. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={`btn btn-small ${small ? "btn-secondary" : "btn-primary"}`} onClick={() => void add()} disabled={busy}>
        {busy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Coins size={15} aria-hidden="true" />}
        {busy ? "Sending test money…" : `Get ${formatMoney(workspace.testMoney.amount, asset.decimals, asset.code)} for testing`}
      </button>
      {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
    </>
  );
}

/** Walks a new workspace to its first payment, then disappears. */
export function GettingStarted({ overview, directory, paid, onChanged }: {
  overview: TreasuryOverview; directory: Directory | null; paid: boolean; onChanged: () => void;
}) {
  const { workspace } = useWorkspace();
  if (!workspace?.testMoney || !directory || paid) return null;
  const funded = asBigInt(directory.contract?.balance ?? "0") > 0n;
  const steps = [
    { title: "Get test money", text: "It arrives in your balance and belongs to no budget yet.", done: funded, action: <TestMoneyButton asset={overview.asset} onAdded={onChanged} /> },
    { title: "Create a budget", text: "Give it some of that money and set its rules.", done: overview.allocations.length > 0, action: <Link href="/allocations" className="btn btn-primary btn-small">Go to Budgets</Link> },
    { title: "Add a payee", text: "Use your own payee, or pick a practice one.", done: directory.payees.length > 0, action: <Link href="/allocations#payees" className="btn btn-primary btn-small">Add a payee</Link> },
    { title: "Ask Asgard to pay them", text: "Write it in the box above, then approve it with your wallet.", done: false, action: <Link href="/agent" className="btn btn-primary btn-small">Open the agent</Link> },
  ];
  const next = steps.findIndex((step) => !step.done);
  return (
    <section className="panel panel-pad first-steps">
      <h2>Make your first payment</h2>
      <ol>
        {steps.map((step, index) => (
          <li key={step.title} className={step.done ? "done" : undefined} aria-current={index === next ? "step" : undefined}>
            <span className="first-step-mark">{step.done ? <Check size={15} strokeWidth={3} aria-label="Done" /> : index + 1}</span>
            <div><strong>{step.title}</strong><p>{step.text}</p>{index === next && step.action}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}
