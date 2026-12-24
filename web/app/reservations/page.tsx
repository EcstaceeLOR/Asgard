"use client";

import { CalendarClock, CircleAlert, ExternalLink, Loader2, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import {
  ReservationRecord,
  apiGet,
  apiPost,
  formatDateTime,
  formatMoney,
  getErrorMessage,
  shortHash,
  stellarExplorerUrl,
} from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import { AppShell } from "../navigation";
import { ErrorPanel, Header, LoadingPanel, SignInPanel, StatusPill } from "../components";

const filters = [
  { value: "all", label: "All" },
  { value: "reserved", label: "Held" },
  { value: "released", label: "Released" },
  { value: "consumed", label: "Paid" },
  { value: "expired", label: "Expired" },
  { value: "failed", label: "Failed" },
];

export default function ReservationsPage() {
  const { actorId, hydrated } = useWorkspace();
  const [reservations, setReservations] = useState<ReservationRecord[] | null>(null);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load(currentFilter = filter) {
    try {
      const data = await apiGet<ReservationRecord[]>(
        currentFilter === "all" ? "/api/v1/reservations" : `/api/v1/reservations?status=${currentFilter}`,
      );
      setReservations(Array.isArray(data) ? data : []);
      setLoadError(null);
    } catch (reason) {
      setLoadError(getErrorMessage(reason, "Could not load payment holds"));
    }
  }

  useEffect(() => {
    setReservations(null);
    setLoadError(null);
    if (!hydrated || !actorId) return;
    void load(filter);
    function onRefresh() { void load(filter); }
    window.addEventListener("asgard:actor-updated", onRefresh);
    return () => window.removeEventListener("asgard:actor-updated", onRefresh);
  }, [filter, hydrated, actorId]);

  async function release(item: ReservationRecord, action: "cancel" | "expire") {
    const prompt = action === "cancel"
      ? `Cancel the hold for "${item.purpose}"? The money will be free to use again.`
      : `Mark the hold for "${item.purpose}" as expired?`;
    if (!window.confirm(prompt)) return;
    setBusyId(item.id);
    setError(null);
    setMessage(null);
    try {
      await apiPost(`/api/v1/reservations/${item.id}/${action}`, { idempotencyKey: `reservation-${action}-${Date.now()}` });
      setMessage(action === "cancel" ? "Hold cancelled. The money is free to use again." : "Hold marked as expired.");
      window.dispatchEvent(new CustomEvent("asgard:data-changed"));
      await load();
    } catch (reason) {
      setError(getErrorMessage(reason, "We could not update this hold"));
    } finally {
      setBusyId(null);
    }
  }

  const title = "Payment holds";
  const subtitle = "See payments that are approved and waiting to be sent.";

  if (!hydrated) {
    return <AppShell><Header eyebrow="Asgard / Holds" title={title} subtitle={subtitle} /><LoadingPanel label="Loading payment holds…" /></AppShell>;
  }
  if (!actorId) {
    return <AppShell><Header eyebrow="Asgard / Holds" title={title} subtitle={subtitle} /><SignInPanel what="payment holds" /></AppShell>;
  }
  if (!reservations && !loadError) {
    return <AppShell><Header eyebrow="Asgard / Holds" title={title} subtitle={subtitle} /><LoadingPanel label="Loading payment holds…" /></AppShell>;
  }
  if (loadError && !reservations) {
    return <AppShell><Header eyebrow="Asgard / Reservations" title={title} subtitle={subtitle} /><ErrorPanel message={loadError} onRetry={() => void load()} /></AppShell>;
  }

  const reservedCount = (reservations || []).filter((item) => item.status === "reserved").length;

  return (
    <AppShell>
      <Header eyebrow="Asgard / Holds" title={title} subtitle={subtitle} />
      {message && <div className="success-banner" role="status">{message}</div>}
      {error && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
      <section className="panel panel-pad">
        <div className="panel-heading">
          <div>
            <h2>All payment holds</h2>
            <p>{reservedCount} active hold{reservedCount === 1 ? "" : "s"} · {reservations?.length || 0} shown</p>
          </div>
          <label className="filter-field">
            <span>Filter</span>
            <select className="input compact" value={filter} onChange={(event) => setFilter(event.target.value)}>
              {filters.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
        {reservations?.length ? (
          <div className="reservation-table">
            <div className="table-header reservation-head">
              <span>Ref</span><span>Payment</span><span>Budget</span><span>Amount</span><span>Status</span><span>Actions</span>
            </div>
            {reservations.map((item) => (
              <div className="table-row reservation-row" key={item.id}>
                <div>
                  <strong>{item.requestKey}</strong>
                  <p>{formatDateTime(item.reservedAt)}</p>
                </div>
                <div>
                  <strong>{item.purpose}</strong>
                  <p>{item.recipientName}</p>
                </div>
                <span>{item.allocationName}</span>
                <strong className="mono-amount">{formatMoney(item.amount, item.assetDecimals, item.assetCode)}</strong>
                <StatusPill status={item.status} />
                <div className="action-row compact-actions">
                  {item.status === "reserved" && (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-tiny"
                        title="Cancel this hold"
                        disabled={busyId !== null}
                        onClick={() => void release(item, "cancel")}
                      >
                        {busyId === item.id ? <Loader2 size={13} className="spin" aria-hidden="true" /> : <RotateCcw size={13} aria-hidden="true" />}
                        Cancel hold
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-tiny"
                        title="Mark this hold as expired"
                        disabled={busyId !== null}
                        onClick={() => void release(item, "expire")}
                      >
                        Expire
                      </button>
                    </>
                  )}
                  {item.transactionHash && item.transactionHash.length > 10 && (
                    <a
                      className="hash-link"
                      href={stellarExplorerUrl("testnet", "tx", item.transactionHash)}
                      target="_blank"
                      rel="noreferrer"
                      title={item.transactionHash}
                    >
                      {shortHash(item.transactionHash)} <ExternalLink size={11} aria-hidden="true" />
                    </a>
                  )}
                  {item.releaseReason && <span className="reason">{item.releaseReason.replaceAll("_", " ")}</span>}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <CalendarClock size={24} aria-hidden="true" />
            <strong>No payment holds</strong>
            <p>{filter === "all" ? "When an approved payment is waiting to be sent, it will show here." : "No holds match this choice."}</p>
          </div>
        )}
      </section>
    </AppShell>
  );
}
