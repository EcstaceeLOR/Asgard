"use client";

import { Check, CircleAlert, ExternalLink, Loader2, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AgentStatus,
  ApprovalQueueItem,
  AsgardApiError,
  apiGet,
  apiPost,
  formatDate,
  formatMoney,
} from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import { AppShell } from "../navigation";
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";

type PolicyResult = {
  outcome?: string;
  checks?: Array<{ key: string; passed?: boolean; status?: string; message: string }>;
};

const newKey = () => `approval-ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function ApprovalsPage() {
  const { role, hydrated, signManagerAction } = useWorkspace();
  const [walletSigning, setWalletSigning] = useState(false);
  const [items, setItems] = useState<ApprovalQueueItem[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approved" | "rejected" | "settlement" | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const selected = items?.find((item) => item.id === selectedId) || items?.[0] || null;

  async function load() {
    try {
      const [data, agent] = await Promise.all([apiGet<ApprovalQueueItem[]>("/api/v1/approvals"), apiGet<AgentStatus>("/api/v1/agent")]);
      setWalletSigning(agent.walletSigning);
      setItems(Array.isArray(data) ? data : []);
      setLoadError(null);
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : "Could not load payments to review");
    }
  }

  useEffect(() => {
    if (!hydrated) return;
    void load();
    function onRefresh() { void load(); }
    window.addEventListener("asgard:actor-updated", onRefresh);
    return () => window.removeEventListener("asgard:actor-updated", onRefresh);
  }, [hydrated]);

  useEffect(() => {
    setRejecting(false);
    setRejectReason("");
    setMessage(null);
    setError(null);
  }, [selectedId]);

  async function decide(decision: "approved" | "rejected", reason?: string) {
    if (!selected) return;
    setBusy(decision);
    setError(null);
    setMessage(null);
    try {
      if (decision === "approved" && walletSigning) {
        const signed = await signManagerAction({ type: "approve_payment", paymentRequestId: selected.id }).catch((failure: unknown) => {
          // Signed earlier but the reply was lost: record it below, then the payment can be sent.
          if (failure instanceof AsgardApiError && failure.code === "ALREADY_APPROVED") return null;
          throw failure;
        });
        if (signed) {
          const { settlement } = signed;
          await load();
          if (settlement?.status === "failed") setError(settlement.failureMessage || "You approved the payment, but it could not be sent.");
          else setMessage(settlement?.status === "confirmed" ? "Approved and paid on Stellar." : "Approved and sent. Stellar has not confirmed it yet.");
          return;
        }
      }
      await apiPost(`/api/v1/payment-requests/${selected.id}/approval`, {
        idempotencyKey: newKey(),
        decision,
        reason: reason?.trim() || null,
      });
      setMessage(decision === "approved" ? "Payment approved. Press Send payment to pay it on Stellar." : "Payment was not approved.");
      setRejecting(false);
      setRejectReason("");
      window.dispatchEvent(new CustomEvent("asgard:data-changed"));
      await load();
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : "We could not save your decision");
    } finally {
      setBusy(null);
    }
  }

  async function settle() {
    if (!selected) return;
    setBusy("settlement");
    setError(null);
    setMessage(null);
    try {
      const result = await apiPost<{ settlement?: { status?: string; failureMessage?: string } }>(
        `/api/v1/payment-requests/${selected.id}/settlement`,
        { idempotencyKey: newKey() },
      );
      const settlement = result?.settlement;
      if (settlement?.status === "failed") {
        setError(settlement.failureMessage || "The payment could not be sent. Please check the server settings and try again.");
      } else {
        setMessage("Payment sent to Stellar.");
      }
      window.dispatchEvent(new CustomEvent("asgard:data-changed"));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The payment could not be sent");
    } finally {
      setBusy(null);
    }
  }

  const title = "Approve payments";
  const subtitle = "Check each payment, then approve or refuse it.";

  if (!hydrated) {
    return <AppShell><Header eyebrow="Asgard / Approvals" title={title} subtitle={subtitle} /><LoadingPanel label="Loading payments to review…" /></AppShell>;
  }
  if (!items && !loadError) {
    return <AppShell><Header eyebrow="Asgard / Approvals" title={title} subtitle={subtitle} /><LoadingPanel label="Loading payments to review…" /></AppShell>;
  }
  if (loadError && !items) {
    return <AppShell><Header eyebrow="Asgard / Approvals" title={title} subtitle={subtitle} /><ErrorPanel message={loadError} onRetry={() => void load()} /></AppShell>;
  }

  const canDecide = role === "admin";
  const policy = selected?.policyResult as PolicyResult | null;

  return (
    <AppShell>
      <Header eyebrow="Asgard / Approvals" title={title} subtitle={subtitle} />
      {message && <div className="success-banner" role="status"><Check size={16} aria-hidden="true" />{message}</div>}
      {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
      <div className="workflow-layout">
        <section className="panel panel-pad">
          <div className="panel-heading">
            <div>
              <h2>{canDecide ? "Waiting for you" : "Waiting for the financial manager"}</h2>
              <p>{items?.filter((item) => item.status === "pending_approval").length || 0} to decide · {items?.filter((item) => item.status === "approved").length || 0} ready to send</p>
            </div>
            <span className="panel-glyph"><ShieldCheck size={20} aria-hidden="true" /></span>
          </div>
          {items?.length ? (
            <div className="queue-list">
              {items.map((item) => (
                <button
                  type="button"
                  className={`queue-item${selected?.id === item.id ? " selected" : ""}`}
                  key={item.id}
                  onClick={() => setSelectedId(item.id)}
                >
                  <div>
                    <strong>{item.purpose}</strong>
                    <span>{item.allocationName || "No budget"} · {item.recipientName} · {formatDate(item.createdAt)}</span>
                  </div>
                  <div>
                    <strong>{formatMoney(item.amount, item.assetDecimals, item.assetCode)}</strong>
                    <StatusPill status={item.status} />
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <ShieldCheck size={24} aria-hidden="true" />
              <strong>All caught up</strong>
              <p>No payments need your OK right now. New ones will show up here.</p>
              <Link href="/payments" className="btn btn-secondary btn-small">Make a payment</Link>
            </div>
          )}
        </section>

        <section className="panel panel-pad">
          {selected ? (
            <>
              <div className="panel-heading">
                <div>
                  <div className="eyebrow">Selected payment</div>
                  <h2>{selected.purpose}</h2>
                  <p>{selected.recipientName} · {selected.allocationName || "No budget"} · {selected.categoryKey}</p>
                </div>
                <StatusPill status={selected.status} />
              </div>
              <div className="detail-stat-grid">
                <div className="detail-stat"><span>Amount</span><strong>{formatMoney(selected.amount, selected.assetDecimals, selected.assetCode)}</strong></div>
                <div className="detail-stat"><span>Requested by</span><strong>{selected.requestedBy}</strong></div>
                <div className="detail-stat"><span>Submitted</span><strong>{formatDate(selected.createdAt)}</strong></div>
                <div className="detail-stat"><span>Expires</span><strong>{selected.expiresAt ? formatDate(selected.expiresAt) : "No expiry"}</strong></div>
              </div>
              <div className="detail-section">
                <h3>Rule check</h3>
                {policy?.checks?.length ? (
                  <div className="policy-list" style={{ marginTop: 12 }}>
                    {policy.checks.map((check) => {
                      const passed = check.passed === true || check.status === "pass";
                      return (
                        <div className="policy-item" key={check.key}>
                          {passed ? <Check size={16} color="#5fe7ba" aria-hidden="true" /> : <X size={16} color="#ff9eaf" aria-hidden="true" />}
                          <span>{check.message}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="empty-state compact">We could not load the rule check for this payment.</div>
                )}
              </div>
              <div className="detail-section">
                {!canDecide && (selected.status === "pending_approval" || selected.status === "approved") && (
                  <p className="responsive-note">Only this workspace&apos;s financial manager can approve or refuse it, with their own wallet.</p>
                )}
                {canDecide && selected.status === "pending_approval" && (
                  <>
                    {rejecting ? (
                      <div className="reject-box">
                        <label className="field">
                          <span>Why are you refusing it?</span>
                          <textarea
                            className="input textarea"
                            value={rejectReason}
                            onChange={(event) => setRejectReason(event.target.value)}
                            placeholder="Tell the person why this payment is not approved."
                            rows={3}
                            autoFocus
                          />
                        </label>
                        <div className="action-row">
                          <button
                            type="button"
                            className="btn btn-danger"
                            disabled={busy !== null || rejectReason.trim().length < 2}
                            onClick={() => void decide("rejected", rejectReason)}
                          >
                            {busy === "rejected" ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <X size={15} aria-hidden="true" />}
                            Refuse payment
                          </button>
                          <button type="button" className="btn btn-ghost" onClick={() => setRejecting(false)} disabled={busy !== null}>Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <div className="action-row">
                        <button type="button" className="btn btn-primary" onClick={() => void decide("approved")} disabled={busy !== null}>
                          {busy === "approved" ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
                          {walletSigning ? "Approve and pay with my wallet" : "Yes, approve payment"}
                        </button>
                        <button type="button" className="btn btn-secondary" onClick={() => setRejecting(true)} disabled={busy !== null}>
                          <X size={16} aria-hidden="true" />Refuse
                        </button>
                      </div>
                    )}
                  </>
                )}
                {canDecide && selected.status === "approved" && (
                  <div className="action-row">
                    <button type="button" className="btn btn-primary" onClick={() => void settle()} disabled={busy !== null}>
                      {busy === "settlement" ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <ExternalLink size={16} aria-hidden="true" />}
                      Send payment
                    </button>
                    <span className="responsive-note">This needs the Stellar signing key to be set up on the server.</span>
                  </div>
                )}
                {selected.status !== "pending_approval" && selected.status !== "approved" && (
                  <p className="responsive-note">This payment is <strong>{selected.status.replaceAll("_", " ")}</strong>. No more actions are needed.</p>
                )}
              </div>
            </>
          ) : (
            <div className="empty-state">
              <Check size={24} aria-hidden="true" />
              <strong>Choose a payment</strong>
              <p>Pick a payment on the left to see the details and decide.</p>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
