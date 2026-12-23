"use client";

import { Check, CircleAlert, ExternalLink, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ApprovalQueueItem, apiGet, apiPost, asBigInt, formatDate, formatMoney } from "../../lib/api";
import { AppShell, ConnectWalletPanel } from "../navigation";
import { useWallet } from "../../lib/wallet";
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";

type PolicyResult = { outcome: string; checks?: Array<{ key: string; passed: boolean; message: string }> };
const key = () => `approval-ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function ApprovalsPage() {
  const { address, ready } = useWallet();
  const [items, setItems] = useState<ApprovalQueueItem[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = items?.find((item) => item.id === selectedId) || items?.[0] || null;
  async function load() {
    try { setItems(await apiGet<ApprovalQueueItem[]>("/api/v1/approvals")); setError(null); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load approvals"); }
  }
  useEffect(() => { if (ready && address) void load(); else if (ready) setItems([]); }, [ready, address]);
  async function decide(decision: "approved" | "rejected") {
    if (!selected) return;
    const reason = decision === "rejected" ? window.prompt("Reason for rejection") : null;
    if (decision === "rejected" && !reason?.trim()) return;
    try {
      await apiPost(`/api/v1/payment-requests/${selected.id}/approval`, { idempotencyKey: key(), decision, reason });
      setMessage(`Payment ${decision}.`);
      await load();
    } catch (reasonValue) { setError(reasonValue instanceof Error ? reasonValue.message : "Approval action failed"); }
  }
  async function settle() {
    if (!selected) return;
    try { await apiPost(`/api/v1/payment-requests/${selected.id}/settlement`, { idempotencyKey: key() }); setMessage("Settlement submitted."); await load(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Settlement could not be submitted"); }
  }
  if (!ready) return <AppShell><Header title="Payment approvals" subtitle="Review policy evidence and authorize eligible requests." /><LoadingPanel /></AppShell>;
  if (!address) return <AppShell><Header title="Payment approvals" subtitle="Review policy evidence and authorize eligible requests." /><section className="panel panel-pad"><ConnectWalletPanel title="Connect to review approvals" description="Approvals are scoped to your connected Stellar wallet and its treasury role." /></section></AppShell>;
  if (!items && !error) return <AppShell><Header title="Payment approvals" subtitle="Review policy evidence and authorize eligible requests." /><LoadingPanel /></AppShell>;
  if (error && !items) return <AppShell><Header title="Payment approvals" subtitle="Review policy evidence and authorize eligible requests." /><ErrorPanel message={error} onRetry={() => void load()} /></AppShell>;
  const policy = selected?.policyResult as PolicyResult | null;
  return <AppShell><Header title="Payment review & approvals" subtitle="Review policy evidence, budget impact, and settlement state before acting." />{message && <div className="success-banner"><Check size={16} />{message}</div>}{error && <div className="inline-error">{error}</div>}<div className="workflow-layout"><section className="panel panel-pad"><div className="panel-heading"><div><h2>Pending approval queue</h2><p>{items?.length || 0} request{items?.length === 1 ? "" : "s"} returned by the API</p></div></div>{items?.length ? <div className="queue-list">{items.map((item) => <button className={`queue-item${selected?.id === item.id ? " selected" : ""}`} key={item.id} onClick={() => setSelectedId(item.id)}><div><strong>{item.purpose}</strong><span>{item.allocationName || "Unallocated"} · {item.recipientName} · {formatDate(item.createdAt)}</span></div><div><strong>{formatMoney(item.amount, item.assetDecimals, item.assetCode)}</strong><StatusPill status={item.status} /></div></button>)}</div> : <div className="empty-state">No pending approvals. New passing requests will appear here.</div>}</section><section className="panel panel-pad">{selected ? <><div className="panel-heading"><div><div className="eyebrow">Request {selected.requestKey}</div><h2>{selected.purpose}</h2><p>{selected.recipientName} · {selected.allocationName || "Unallocated"} · {selected.categoryKey}</p></div><StatusPill status={selected.status} /></div><div className="detail-stat-grid"><div className="detail-stat"><span>Amount</span><strong>{formatMoney(selected.amount, selected.assetDecimals, selected.assetCode)}</strong></div><div className="detail-stat"><span>Requested by</span><strong>{selected.requestedBy}</strong></div><div className="detail-stat"><span>Submitted</span><strong>{formatDate(selected.createdAt)}</strong></div><div className="detail-stat"><span>Expires</span><strong>{selected.expiresAt ? formatDate(selected.expiresAt) : "No expiry"}</strong></div></div><div className="detail-section"><h3>Policy checklist</h3>{policy?.checks?.length ? <div className="policy-list" style={{ marginTop: 12 }}>{policy.checks.map((check) => <div className="policy-item" key={check.key}><Check size={16} color={check.passed ? "#57e4b2" : "#ff9eaf"} /><span>{check.message}</span></div>)}</div> : <div className="empty-state">Policy evidence was not returned for this request.</div>}</div><div className="detail-section action-row">{selected.status === "pending_approval" && <><button className="button" onClick={() => void decide("approved")}><Check size={16} />Approve payment</button><button className="button secondary" onClick={() => void decide("rejected")}><X size={16} />Reject request</button></>}{selected.status === "approved" && <button className="button" onClick={() => void settle()}><ExternalLink size={16} />Start Stellar settlement</button>}</div></> : <div className="empty-state">Select a payment request to review its evidence.</div>}</section></div></AppShell>;
}
