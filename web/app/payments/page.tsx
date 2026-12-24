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
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";

interface PaymentResult {
  paymentRequest: { id: string; requestKey: string; status: string; amount: string; purpose: string };
  evaluation: {
    outcome: string;
    policyVersion: number | null;
    checks: Array<{ key: string; passed: boolean; message: string }>;
  } | null;
}

const newKey = () => `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function PaymentsPage() {
  const { actorId, wallet } = useWorkspace();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [details, setDetails] = useState<AllocationDetails | null>(null);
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
        const first = data.allocations[0];
        if (first) setAllocationId((current) => current || first.id);
      })
      .catch((reason: unknown) => {
        if ((reason as { name?: string }).name !== "AbortError") {
          setLoadError(reason instanceof Error ? reason.message : "Could not load payment form");
        }
      });
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    if (!allocationId) return;
    const controller = new AbortController();
    setDetailsLoading(true);
    setDetails(null);
    apiGet<AllocationDetails>(`/api/v1/allocations/${allocationId}`, controller.signal)
      .then((data) => {
        setDetails(data);
        setCategoryKey(data.categories[0]?.key || "");
        setRecipientId(data.recipients.find((item) => item.approved)?.id || data.recipients[0]?.id || "");
      })
      .catch((reason: unknown) => {
        if ((reason as { name?: string }).name !== "AbortError") {
          setError(reason instanceof Error ? reason.message : "Could not load the spending rules");
        }
      })
      .finally(() => setDetailsLoading(false));
    return () => controller.abort();
  }, [allocationId]);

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

  const hasActor = Boolean(actorId || wallet);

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
              <select className="input" value={allocationId} onChange={(event) => setAllocationId(event.target.value)} required>
                {overview.allocations.map((allocation) => (
                  <option key={allocation.id} value={allocation.id}>{allocation.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Who to pay</span>
              <select className="input" value={recipientId} onChange={(event) => setRecipientId(event.target.value)} required disabled={detailsLoading}>
                {detailsLoading && <option value="">Loading people…</option>}
                {details?.recipients.map((recipient) => (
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
                {details?.categories.map((category) => (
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
              <span>Connect your wallet or choose who you are in <Link href="/settings">Settings</Link> before sending.</span>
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
              <p>{details ? `${details.allocation.name} · these rules apply` : detailsLoading ? "Loading rules…" : "Choose a budget"}</p>
            </div>
            <span className="panel-glyph panel-glyph-mint"><ShieldCheck size={20} aria-hidden="true" /></span>
          </div>
          {details?.policy ? (
            <div className="policy-list">
              <div className="policy-item"><CheckCircle2 size={16} aria-hidden="true" /><span>Most one payment can be {formatMoney(details.policy.maxSinglePaymentAmount, overview.asset.decimals, overview.asset.code)}</span></div>
              <div className="policy-item"><CheckCircle2 size={16} aria-hidden="true" /><span>{details.policy.requiresApproval ? "A second person must say yes before money is sent" : "No second approval needed"}</span></div>
              <div className="policy-item"><CheckCircle2 size={16} aria-hidden="true" /><span>{details.policy.enforceReserveFloor ? "A backup amount is kept safe in this budget" : "No backup amount is set"}</span></div>
            </div>
          ) : (
            <div className="empty-state compact">{detailsLoading ? "Loading rules…" : "No spending rules are set for this budget."}</div>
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
                <span className="result-icon"><CheckCircle2 size={18} aria-hidden="true" /></span>
                <div>
                  <h3>Request sent</h3>
                  <p>Reference: {result.paymentRequest.requestKey}</p>
                </div>
                <StatusPill status={result.paymentRequest.status} />
              </div>
              <div className="result-amount">{formatMoney(result.paymentRequest.amount, overview.asset.decimals, overview.asset.code)}</div>
              <p className="result-purpose">{result.paymentRequest.purpose}</p>
              {result.evaluation?.checks?.length ? (
                <div className="result-checks">
                  {result.evaluation.checks.map((check) => (
                    <div className="policy-item" key={check.key}>
                      {check.passed ? <CheckCircle2 size={15} color="#5fe7ba" aria-hidden="true" /> : <XCircle size={15} color="#ff9eaf" aria-hidden="true" />}
                      <span>{check.message}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="result-actions">
                <Link href="/approvals" className="btn btn-secondary btn-small">Go to approvals</Link>
                <Link href="/activity" className="btn btn-ghost btn-small">View history</Link>
              </div>
            </div>
          )}
        </aside>
      </div>
    </AppShell>
  );
}
