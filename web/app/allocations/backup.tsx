"use client";

import { Check, CircleAlert, Loader2, LockKeyhole } from "lucide-react";
import { FormEvent, useState } from "react";
import { Allocation, TreasuryOverview, allocationAvailable, asBigInt, formatMoney, getErrorMessage, parseMoneyInput } from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";

export function BackupAmount({ allocation, asset, onChanged }: { allocation: Allocation; asset: TreasuryOverview["asset"]; onChanged: () => void }) {
  const { role, signManagerAction } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  if (role !== "admin") return null;

  const money = (value: bigint) => formatMoney(value, asset.decimals, asset.code);
  const current = asBigInt(allocation.protectedReserveFloor);
  const most = allocationAvailable(allocation) + current;
  const parse = () => /^0+(\.0+)?$/.test(amount.trim()) ? 0n : BigInt(parseMoneyInput(amount, asset.decimals));
  let next: bigint | null = null;
  try {
    next = parse();
  } catch {
    // Still being typed. Submitting explains what is wrong.
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const value = parse();
      await signManagerAction({ type: "set_backup_amount", allocationId: allocation.id, amount: value.toString(), reason: reason.trim() });
      setMessage(`Done. The backup amount is now ${money(value)}.`);
      setOpen(false);
      setAmount("");
      setReason("");
      onChanged();
    } catch (failure) {
      setError(getErrorMessage(failure, "The backup amount was not changed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="backup-amount">
      {!open && (
        <button type="button" className="btn btn-secondary btn-small" onClick={() => { setOpen(true); setMessage(null); }}>
          <LockKeyhole size={14} aria-hidden="true" />Change backup amount
        </button>
      )}
      {open && (
        <form className="agent-grant" onSubmit={save}>
          <p className="responsive-note">{money(current)} is locked now. Lower it to unlock money, or enter 0 to unlock all of it.</p>
          <label className="field"><span>New backup amount ({asset.code})</span>
            <input className="input" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required autoFocus />
          </label>
          <label className="field"><span>Reason</span>
            <input className="input" value={reason} maxLength={300} placeholder="For example, a late invoice" onChange={(event) => setReason(event.target.value)} required />
          </label>
          {next !== null && next !== current && (
            <p className="responsive-note" role="status">
              {next > most ? `The most you can lock is ${money(most)}.`
                : next < current ? `This unlocks ${money(current - next)}. You will have ${money(most - next)} left to spend.`
                  : `This locks ${money(next - current)} more. You will have ${money(most - next)} left to spend.`}
            </p>
          )}
          <div className="agent-pair">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy || (next !== null && (next > most || next === current))}>
              {busy && <Loader2 size={15} className="spin" aria-hidden="true" />}{busy ? "Waiting for your wallet…" : "Sign with my wallet"}
            </button>
          </div>
        </form>
      )}
      {message && <div className="success-banner" role="status"><Check size={16} aria-hidden="true" />{message}</div>}
      {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
    </div>
  );
}
