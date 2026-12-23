"use client";

import { CalendarClock, Eye, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { ReservationRecord, apiGet, apiPost, formatDate, formatMoney } from "../../lib/api";
import { AppShell, ConnectWalletPanel } from "../navigation";
import { useWallet } from "../../lib/wallet";
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";

export default function ReservationsPage() {
  const { address, ready } = useWallet();
  const [reservations, setReservations] = useState<ReservationRecord[] | null>(null);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);
  async function load() {
    try { setReservations(await apiGet<ReservationRecord[]>(filter === "all" ? "/api/v1/reservations" : `/api/v1/reservations?status=${filter}`)); setError(null); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load reservations"); }
  }
  useEffect(() => { if (ready && address) void load(); }, [filter, ready, address]);
  async function release(item: ReservationRecord, action: "cancel" | "expire") {
    try { await apiPost(`/api/v1/reservations/${item.id}/${action}`, {}); await load(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Reservation release failed"); }
  }
  if (!ready) return <AppShell><Header title="Reservations & audit" subtitle="Track pending commitments and their release evidence." /><LoadingPanel /></AppShell>;
  if (!address) return <AppShell><Header title="Reservations & audit" subtitle="Track pending commitments and their release evidence." /><section className="panel panel-pad"><ConnectWalletPanel title="Connect to inspect reservations" description="Your wallet identity is required to see reservation state and release evidence." /></section></AppShell>;
  if (!reservations && !error) return <AppShell><Header title="Reservations & audit" subtitle="Track pending commitments and their release evidence." /><LoadingPanel /></AppShell>;
  if (error && !reservations) return <AppShell><Header title="Reservations & audit" subtitle="Track pending commitments and their release evidence." /><ErrorPanel message={error} onRetry={() => void load()} /></AppShell>;
  return <AppShell><Header title="Reservations & audit" subtitle="Track pending commitments and their release evidence." />{error && <div className="inline-error">{error}</div>}<section className="panel panel-pad"><div className="panel-heading"><div><h2>Pending commitments</h2><p>Reservation state and release reasons are returned from PostgreSQL and Soroban evidence.</p></div><select className="input compact" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All statuses</option><option value="reserved">Reserved</option><option value="released">Released</option><option value="expired">Expired</option><option value="consumed">Consumed</option><option value="failed">Failed</option></select></div>{reservations?.length ? <div className="reservation-table"><div className="table-header reservation-head"><span>Reference</span><span>Description</span><span>Allocation</span><span>Amount</span><span>Status</span><span>Actions</span></div>{reservations.map((item) => <div className="table-row reservation-row" key={item.id}><div><strong>{item.requestKey}</strong><p>{formatDate(item.reservedAt)}</p></div><div><strong>{item.purpose}</strong><p>{item.recipientName}</p></div><span>{item.allocationName}</span><strong>{formatMoney(item.amount, item.assetDecimals, item.assetCode)}</strong><StatusPill status={item.status} /><div className="action-row compact-actions">{item.status === "reserved" && <button className="icon-button" title="Cancel reservation" onClick={() => void release(item, "cancel")}><RotateCcw size={15} /></button>}{item.releaseReason && <span className="reason">{item.releaseReason}</span>}<Eye size={15} color="#bca4ef" /></div></div>)}</div> : <div className="empty-state"><CalendarClock size={24} style={{ marginBottom: 8 }} /><p>No reservations match this filter.</p></div>}</section></AppShell>;
}
