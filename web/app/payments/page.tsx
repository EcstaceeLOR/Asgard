"use client";

import { CheckCircle2, CircleAlert, FileText, Send, ShieldCheck, XCircle } from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import {
  AllocationDetails,
  TreasuryOverview,
  apiGet,
  apiPost,
  formatMoney,
  parseMoneyInput,
} from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import { AppShell } from "../navigation";
import { ApprovalRule } from "../approval-rule";
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";

interface PaymentResult {
  paymentRequest: { id: string; requestKey: string; status: string; amount: string; purpose: string };
  evaluation: {
    outcome: string;
    policyVersion: number | null;
    checks: Array<{ key: string; status: string; message: string }>;
    selection?: { reason: string; considered: Array<{ allocationId: string; name: string; eligible: boolean; reasons: string[] }> };
  } | null;
}

const newKey = () => `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function PaymentsPage() {
  const { actorId } = useWorkspace();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [allDetails, setAllDetails] = useState<AllocationDetails[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [allocationId, setAllocationId] = useState("");
  const [recipientId, setRecipientId] = useState("");
  const [categoryKey, setCategoryKey] = useState("");
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [result, setResult] = useState<PaymentResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal)
      .then((data) => {
        setOverview(data);
      })
      .catch((reason: unknown) => {
        if ((reason as { name?: string }).name !== "AbortError") {
          setLoadError(reason instanceof Error ? reason.message : "Could not load payment form");
        }
      });
    return () => controller.abort();
  }, [retry]);

  // With no budget chosen, offer every person and spending type across all budgets.
  const details = allocationId ? allDetails.find((item) => item.allocation.id === allocationId) ?? null : null;
  const options = details ? [details] : allDetails;
  const recipients = [...new Map(options.flatMap((item) => item.recipients).map((item) => [item.id, item])).values()];
  const categories = [...new Map(options.flatMap((item) => item.categories).map((item) => [item.key, item])).values()];

  useEffect(() => {
    if (recipients.length && !recipients.some((item) => item.id === recipientId)) {
      setRecipientId(recipients.find((item) => item.approved)?.id || recipients[0].id);
    }
    if (categories.length && !categories.some((item) => item.key === categoryKey)) setCategoryKey(categories[0].key);
  }, [recipients, categories, recipientId, categoryKey]);

  useEffect(() => {
    if (!overview) return;
    const controller = new AbortController();
    setDetailsLoading(true);
    Promise.all(overview.allocations.map((item) => apiGet<AllocationDetails>(`/api/v1/allocations/${item.id}`, controller.signal)))
      .then(setAllDetails)
      .catch((reason: unknown) => {
        if ((reason as { name?: string }).name !== "AbortError") {
          setError(reason instanceof Error ? reason.message : "Could not load the spending rules");
        }
      })
      .finally(() => setDetailsLoading(false));
    return () => controller.abort();
  }, [overview]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!overview) return;
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      if (!recipientId) throw new Error("Select a recipient before submitting.");
      if (!categoryKey) throw new Error("Select an expense category before submitting.");
      if (!purpose.trim()) throw new Error("Describe what this payment is for.");
      const baseAmount = parseMoneyInput(amount, overview.asset.decimals);
      const requestKey = newKey();
      const created = await apiPost<PaymentResult>("/api/v1/payment-requests", {
        requestKey,
        idempotencyKey: requestKey,
        treasuryId: overview.treasury.id,
        allocationId: allocationId || null,
        recipientId,
        assetId: overview.asset.id,
        amount: baseAmount,
        purpose: purpose.trim(),
        categoryKey,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      });
      setResult(created);
      setAmount("");
      setPurpose("");
      setExpiresAt("");
      window.dispatchEvent(new CustomEvent("asgard:data-changed"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Payment request could not be created");
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError && !overview) {
    return (
      <AppShell>
        <Header eyebrow="Asgard / Payments" title="Make a payment" subtitle="Fill in the form and we will check the rules for you." />
        <ErrorPanel message={loadError} onRetry={() => setRetry((value) => value + 1)} />
      </AppShell>
    );
  }
  if (!overview) {
    return (
      <AppShell>
        <Header eyebrow="Asgard / Payments" title="Make a payment" subtitle="Fill in the form and we will check the rules for you." />
        <LoadingPanel label="Loading budgets and rules…" />
      </AppShell>
    );
  }

  const hasActor = Boolean(actorId);

  return (
    <AppShell>
      <Header
        eyebrow="Asgard / Payments"
        title="Make a payment"
        subtitle="Fill in the form. We will check the rules and tell you what to do next."
      />
      <div className="workflow-layout">
        <form className="panel panel-pad" onSubmit={submit}>
          <div className="panel-heading">
            <div>
              <h2>Payment details</h2>
              <p>Tell us who to pay and what it is for.</p>
            </div>
            <span className="panel-glyph"><FileText size={20} aria-hidden="true" /></span>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Budget</span>
              <select className="input" value={allocationId} onChange={(event) => setAllocationId(event.target.value)}>
                <option value="">Let Asgard choose</option>
                {overview.allocations.map((allocation) => (
                  <option key={allocation.id} value={allocation.id}>{allocation.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Who to pay</span>
              <select className="input" value={recipientId} onChange={(event) => setRecipientId(event.target.value)} required disabled={detailsLoading}>
                {detailsLoading && <option value="">Loading people…</option>}
                {!detailsLoading && recipients.length === 0 && <option value="">Nobody yet. Add a payee on Budgets.</option>}
                {recipients.map((recipient) => (
                  <option key={recipient.id} value={recipient.id}>
                    {recipient.displayName}{recipient.approved ? " · OK to pay" : " · not on the list"}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Amount ({overview.asset.code})</span>
              <div className="input-affix">
                <input className="input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} required />
                <em>{overview.asset.code}</em>
              </div>
            </label>
            <label className="field">
              <span>Type of spending</span>
              <select className="input" value={categoryKey} onChange={(event) => setCategoryKey(event.target.value)} required disabled={detailsLoading}>
                {detailsLoading && <option value="">Loading types…</option>}
                {!detailsLoading && categories.length === 0 && <option value="">Create a budget first</option>}
                {categories.map((category) => (
                  <option key={category.key} value={category.key}>{category.name}</option>
                ))}
              </select>
            </label>
            <label className="field full">
              <span>What is it for?</span>
              <input className="input" placeholder="For example: Website design" value={purpose} onChange={(event) => setPurpose(event.target.value)} required maxLength={160} />
            </label>
            <label className="field">
              <span>Last day to pay <em>optional</em></span>
              <input className="input" type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
            </label>
          </div>
          {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
          {!hasActor && (
            <div className="inline-note">
              <CircleAlert size={15} aria-hidden="true" />
              <span>You can try the form, but sending is switched off in the demo. <Link href="/enter?own">Pay from your own workspace</Link></span>
            </div>
          )}
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={submitting || detailsLoading || !recipientId || !categoryKey || !hasActor}>
              {submitting ? "Checking…" : <><Send size={15} aria-hidden="true" />Check and send request</>}
            </button>
            <Link href="/approvals" className="btn btn-ghost">View approvals</Link>
          </div>
        </form>

        <aside className="panel panel-pad policy-panel">
          <div className="panel-heading">
            <div>
              <h2>Spending rules</h2>
              <p>{details ? `${details.allocation.name} · these rules apply` : detailsLoading ? "Loading rules…" : "Asgard will pick the budget"}</p>
            </div>
            <span className="panel-glyph panel-glyph-mint"><ShieldCheck size={20} aria-hidden="true" /></span>
          </div>
          {details?.policy ? (
            <div className="policy-list">
              <div className="policy-item"><CheckCircle2 size={16} aria-hidden="true" /><span>Most one payment can be {formatMoney(details.policy.maxSinglePaymentAmount, overview.asset.decimals, overview.asset.code)}</span></div>
              <div className="policy-item"><CheckCircle2 size={16} aria-hidden="true" /><span><ApprovalRule allocationId={details.allocation.id} required={details.policy.requiresApproval} asset={overview.asset} /></span></div>
              <div className="policy-item"><CheckCircle2 size={16} aria-hidden="true" /><span>{BigInt(details.allocation.protectedReserveFloor) > 0n ? "A backup amount is kept safe in this budget" : "No backup amount is set"}</span></div>
            </div>
          ) : (
            <div className="empty-state compact">{detailsLoading ? "Loading rules…" : details ? "No spending rules are set for this budget." : "Asgard checks every budget and picks one that fits. If you name a budget in “What is it for?”, only that budget is used."}</div>
          )}
          {details && (
            <div className="detail-section">
              <h3>About this budget</h3>
              <div className="mini-facts">
                <div><span>Spending types</span><strong>{details.categories.length}</strong></div>
                <div><span>People</span><strong>{details.recipients.length}</strong></div>
                <div><span>Backup amount</span><strong>{formatMoney(details.allocation.protectedReserveFloor, overview.asset.decimals, overview.asset.code)}</strong></div>
              </div>
            </div>
          )}
          {result && (
            <div className="result-card" role="status">
              <div className="result-head">
                <span className="result-icon">{result.evaluation?.outcome === "pass" ? <CheckCircle2 size={18} aria-hidden="true" /> : <XCircle size={18} color="#ff9eaf" aria-hidden="true" />}</span>
                <div>
                  <h3>{result.evaluation?.outcome === "pass" ? "Request sent. The money is now on hold." : "Request refused"}</h3>
                  <p>Reference: {result.paymentRequest.requestKey}</p>
                </div>
                <StatusPill status={result.paymentRequest.status} />
              </div>
              <div className="result-amount">{formatMoney(result.paymentRequest.amount, overview.asset.decimals, overview.asset.code)}</div>
              <p className="result-purpose">{result.paymentRequest.purpose}</p>
              {result.evaluation?.selection && (
                <div className="result-checks">
                  <p><strong>{result.evaluation.selection.reason}</strong></p>
                  {result.evaluation.selection.considered.map((item) => (
                    <div className="policy-item" key={item.allocationId}>
                      {item.eligible ? <CheckCircle2 size={15} color="#5fe7ba" aria-hidden="true" /> : <XCircle size={15} color="#ff9eaf" aria-hidden="true" />}
                      <span>{item.name}{item.eligible ? " can pay" : `: ${item.reasons.join(". ")}`}</span>
                    </div>
                  ))}
                </div>
              )}
              {result.evaluation?.checks?.length ? (
                <div className="result-checks">
                  {result.evaluation.checks.map((check) => (
                    <div className="policy-item" key={check.key}>
                      {check.status === "pass" ? <CheckCircle2 size={15} color="#5fe7ba" aria-hidden="true" /> : <XCircle size={15} color="#ff9eaf" aria-hidden="true" />}
                      <span>{check.message}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="result-actions">
                <Link href="/approvals" className="btn btn-secondary btn-small">Go to approvals</Link>
                <Link href="/history" className="btn btn-ghost btn-small">View history</Link>
              </div>
            </div>
          )}
        </aside>
      </div>
    </AppShell>
  );
}
