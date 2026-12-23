"use client";

import { CheckCircle2, FileText, Send, ShieldCheck } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { AllocationDetails, TreasuryOverview, apiGet, apiPost, formatDate, formatMoney, parseMoneyInput } from "../../lib/api";
import { AppShell, ConnectWalletPanel } from "../navigation";
import { useWallet } from "../../lib/wallet";
import { ErrorPanel, Header, LoadingPanel } from "../components";

interface PaymentResult {
  paymentRequest: { id: string; requestKey: string; status: string; amount: string; purpose: string };
  evaluation: { outcome: string; policyVersion: number | null; checks: Array<{ key: string; passed: boolean; message: string }> } | null;
}

const adminRequestKey = () => `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function PaymentsPage() {
  const { address } = useWallet();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [details, setDetails] = useState<AllocationDetails | null>(null);
  const [allocationId, setAllocationId] = useState("");
  const [recipientId, setRecipientId] = useState("");
  const [categoryKey, setCategoryKey] = useState("");
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [result, setResult] = useState<PaymentResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal).then((data) => {
      setOverview(data);
      const first = data.allocations[0];
      if (first) setAllocationId(first.id);
    }).catch((reason: unknown) => { if ((reason as { name?: string }).name !== "AbortError") setError(reason instanceof Error ? reason.message : "Could not load payment form"); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!allocationId) return;
    const controller = new AbortController();
    apiGet<AllocationDetails>(`/api/v1/allocations/${allocationId}`, controller.signal).then((data) => {
      setDetails(data);
      setCategoryKey(data.categories[0]?.key || "");
      setRecipientId(data.recipients.find((item) => item.approved)?.id || data.recipients[0]?.id || "");
    }).catch((reason: unknown) => { if ((reason as { name?: string }).name !== "AbortError") setError(reason instanceof Error ? reason.message : "Could not load allocation policy"); });
    return () => controller.abort();
  }, [allocationId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!overview) return;
    setSubmitting(true);
    setError(null);
    try {
      const baseAmount = parseMoneyInput(amount, overview.asset.decimals);
      const created = await apiPost<PaymentResult>("/api/v1/payment-requests", {
        requestKey: adminRequestKey(),
        idempotencyKey: adminRequestKey(),
        treasuryId: overview.treasury.id,
        allocationId: allocationId || null,
        recipientId,
        assetId: overview.asset.id,
        amount: baseAmount,
        purpose,
        categoryKey,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      });
      setResult(created);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Payment request could not be created");
    } finally {
      setSubmitting(false);
    }
  }

  if (error && !overview) return <AppShell><Header title="Payments" subtitle="Submit a structured payment request without AI." /><ErrorPanel message={error} onRetry={() => window.location.reload()} /></AppShell>;
  if (!overview) return <AppShell><Header title="Payments" subtitle="Submit a structured payment request without AI." /><LoadingPanel /></AppShell>;
  if (!address) return <AppShell><Header title="Payments" subtitle="Create a policy-checked payment request." /><section className="panel panel-pad"><ConnectWalletPanel title="Connect to create a payment" description="Asgard uses your Stellar wallet as the signed workspace identity before a payment can be submitted." /></section></AppShell>;
  return <AppShell><Header title="New payment request" subtitle="Submit a structured request; policy evaluation remains the source of truth." /><div className="workflow-layout"><form className="panel panel-pad" onSubmit={submit}><div className="panel-heading"><div><h2>Payment details</h2><p>Every field is persisted and evaluated by the API.</p></div><FileText size={22} color="#caa3ff" /></div><div className="form-grid"><label className="field"><span>Allocation</span><select className="input" value={allocationId} onChange={(event) => setAllocationId(event.target.value)} required>{overview.allocations.map((allocation) => <option key={allocation.id} value={allocation.id}>{allocation.name}</option>)}</select></label><label className="field"><span>Recipient</span><select className="input" value={recipientId} onChange={(event) => setRecipientId(event.target.value)} required>{details?.recipients.map((recipient) => <option key={recipient.id} value={recipient.id}>{recipient.displayName}{recipient.approved ? " · approved" : " · not approved"}</option>)}</select></label><label className="field"><span>Amount ({overview.asset.code})</span><input className="input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label><label className="field"><span>Expense category</span><select className="input" value={categoryKey} onChange={(event) => setCategoryKey(event.target.value)} required>{details?.categories.map((category) => <option key={category.key} value={category.key}>{category.name}</option>)}</select></label><label className="field full"><span>Purpose</span><input className="input" placeholder="What is this payment for?" value={purpose} onChange={(event) => setPurpose(event.target.value)} required /></label><label className="field"><span>Expiry (optional)</span><input className="input" type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} /></label></div>{error && <div className="inline-error">{error}</div>}<button className="button" type="submit" disabled={submitting || !recipientId || !categoryKey}>{submitting ? "Evaluating…" : <><Send size={15} />Submit for policy evaluation</>}</button><p className="responsive-note">Signed by the connected Stellar wallet. No secret key is stored by Asgard.</p></form><aside className="panel panel-pad policy-panel"><div className="panel-heading"><div><h2>Policy preview</h2><p>{details ? `${details.allocation.name} · persisted policy` : "Choose an allocation"}</p></div><ShieldCheck size={22} color="#57e4b2" /></div>{details?.policy ? <div className="policy-list"><div className="policy-item"><CheckCircle2 size={16} /><span>Maximum single payment: {formatMoney(details.policy.maxSinglePaymentAmount, overview.asset.decimals, overview.asset.code)}</span></div><div className="policy-item"><CheckCircle2 size={16} /><span>{details.policy.requiresApproval ? "Approval required before settlement" : "No approval required"}</span></div><div className="policy-item"><CheckCircle2 size={16} /><span>{details.policy.enforceReserveFloor ? "Protected reserve floor enforced" : "Protected reserve floor not enforced"}</span></div></div> : <div className="empty-state">No policy is configured for this allocation.</div>}{result && <div className="detail-section"><h3>Request created</h3><p className="responsive-note">{result.paymentRequest.requestKey} · {formatMoney(result.paymentRequest.amount, overview.asset.decimals, overview.asset.code)} · {result.paymentRequest.status}</p>{result.evaluation?.checks.map((check) => <div className="policy-item" key={check.key} style={{ marginTop: 10 }}><CheckCircle2 size={16} color={check.passed ? "#57e4b2" : "#ff9eaf"} /><span>{check.message}</span></div>)}</div>}</aside></div></AppShell>;
}
