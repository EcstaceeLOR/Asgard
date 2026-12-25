"use client";

import { Check, CircleAlert, KeyRound, Loader2 } from "lucide-react";
import { FormEvent, useState } from "react";
import { AgentStatus, TreasuryOverview, formatDate, formatMoney, getErrorMessage, parseMoneyInput } from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";

function inDays(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function AgentLimits({ status, overview, onChanged }: { status: AgentStatus; overview: TreasuryOverview; onChanged: () => Promise<void> }) {
  const { role, signManagerAction } = useWorkspace();
  const { code, decimals } = overview.asset;
  const [allocationId, setAllocationId] = useState("");
  const [each, setEach] = useState("");
  const [total, setTotal] = useState("");
  const [until, setUntil] = useState(() => inDays(7));
  const [scope, setScope] = useState<"manager" | "members">("manager");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const isManager = role === "admin";
  const chosen = overview.allocations.find((item) => item.id === allocationId)?.name ?? "any budget";

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await work();
      setMessage(done);
      await onChanged();
    } catch (reason) {
      setError(getErrorMessage(reason, "The limit was not changed"));
    } finally {
      setBusy(false);
    }
  }

  function grant(event: FormEvent) {
    event.preventDefault();
    void run(() => signManagerAction({
      type: "grant_mandate", allocationId: allocationId || null, scope,
      maxPayment: parseMoneyInput(each, decimals), totalLimit: parseMoneyInput(total, decimals),
      expiresAt: new Date(`${until}T23:59:59`).toISOString(),
    }), `Limit signed. The agent can now pay from ${chosen} within it.`);
  }

  return (
    <aside className="panel panel-pad policy-panel">
      <div className="panel-heading">
        <div>
          <h2>What the agent may pay</h2>
          <p>The financial manager signs these limits. The Stellar contract enforces them, and everything else waits for approval.</p>
        </div>
        <span className="panel-glyph panel-glyph-mint"><KeyRound size={20} aria-hidden="true" /></span>
      </div>

      {status.limits.length === 0 && <p className="responsive-note">No limits are signed, so every payment waits for approval.</p>}
      {status.limits.map((limit) => {
        const budget = overview.allocations.find((item) => item.id === limit.allocationId);
        return (
          <div className="agent-limit" key={limit.allocationId ?? "any"}>
            <h3>{limit.allocationId ? budget?.name ?? "Budget" : "Any budget Asgard chooses"}{!limit.active && " (ended)"}</h3>
            <p>Up to {formatMoney(limit.maxPayment, decimals, code)} each, {formatMoney(limit.totalLimit, decimals, code)} in total</p>
            <progress max={100} value={Number(BigInt(limit.spent) * 100n / BigInt(limit.totalLimit))} aria-label="Share of the limit used" />
            <p>{formatMoney(limit.spent, decimals, code)} used · until {formatDate(limit.expiresAt)} · {limit.scope === "members" ? "for anyone in the workspace" : "for the manager only"}</p>
            {isManager && (
              <button type="button" className="btn btn-secondary btn-small" disabled={busy}
                onClick={() => void run(() => signManagerAction({ type: "revoke_mandate", allocationId: limit.allocationId }), "Limit removed.")}>
                Remove limit
              </button>
            )}
          </div>
        );
      })}

      {isManager && status.walletSigning && (
        <form className="agent-grant" onSubmit={grant}>
          <h3>Set a limit</h3>
          <label className="field"><span>Where it may pay from</span>
            <select className="input" value={allocationId} onChange={(event) => setAllocationId(event.target.value)}>
              <option value="">Any budget Asgard chooses</option>
              {overview.allocations.map((item) => <option key={item.id} value={item.id}>Only {item.name}</option>)}
            </select>
          </label>
          <div className="agent-pair">
            <label className="field"><span>Most per payment ({code})</span>
              <input className="input" inputMode="decimal" value={each} onChange={(event) => setEach(event.target.value)} required />
            </label>
            <label className="field"><span>Total ({code})</span>
              <input className="input" inputMode="decimal" value={total} onChange={(event) => setTotal(event.target.value)} required />
            </label>
          </div>
          <label className="field"><span>Last day</span>
            <input className="input" type="date" min={inDays(0)} value={until} onChange={(event) => setUntil(event.target.value)} required />
          </label>
          <label className="field"><span>Whose instructions may use it</span>
            <select className="input" value={scope} onChange={(event) => setScope(event.target.value as "manager" | "members")}>
              <option value="manager">Only mine</option>
              <option value="members">Anyone who joins this workspace</option>
            </select>
          </label>
          <button type="submit" className="btn btn-primary btn-full" disabled={busy}>
            {busy && <Loader2 size={15} className="spin" aria-hidden="true" />}{busy ? "Waiting for your wallet…" : `Sign limit for ${chosen}`}
          </button>
          <p className="responsive-note">Each budget's own rules still apply, so payroll money stays protected. A limit for one budget is used before the general one. Signing again replaces the old limit and starts its total from zero.</p>
        </form>
      )}
      {message && <div className="success-banner" role="status"><Check size={16} aria-hidden="true" />{message}</div>}
      {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
    </aside>
  );
}
