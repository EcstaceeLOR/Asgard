"use client";

import { Download, ExternalLink, FileClock } from "lucide-react";
import { useEffect, useState } from "react";
import { AuditRecord, apiGet, formatDate } from "../../lib/api";
import { AppShell, ConnectWalletPanel } from "../navigation";
import { useWallet } from "../../lib/wallet";
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";

function payloadHash(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const value = (payload as Record<string, unknown>).transactionHash;
  return typeof value === "string" ? value : null;
}

function csvValue(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

export default function ActivityPage() {
  const { address, ready } = useWallet();
  const [events, setEvents] = useState<AuditRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (ready && address) apiGet<AuditRecord[]>("/api/v1/audit").then(setEvents).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load audit trail")); }, [ready, address]);
  function exportCsv() {
    if (!events) return;
    const rows = [["Timestamp", "Event", "Entity", "Source", "Actor", "Transaction hash"], ...events.map((event) => [event.occurredAt, event.eventType, event.entityType, event.source, event.actorName || "", payloadHash(event.payload) || ""])];
    const blob = new Blob([rows.map((row) => row.map(csvValue).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `asgard-audit-${new Date().toISOString().slice(0, 10)}.csv`; anchor.click(); URL.revokeObjectURL(url);
  }
  if (!ready) return <AppShell><Header title="Activity & audit" subtitle="Inspect a verifiable record of payment decisions and Stellar evidence." /><LoadingPanel /></AppShell>;
  if (!address) return <AppShell><Header title="Activity & audit" subtitle="Inspect a verifiable record of payment decisions and Stellar evidence." /><section className="panel panel-pad"><ConnectWalletPanel title="Connect to view audit evidence" description="Activity is private to the connected treasury workspace." /></section></AppShell>;
  if (!events && !error) return <AppShell><Header title="Activity & audit" subtitle="Inspect a verifiable record of payment decisions and Stellar evidence." /><LoadingPanel /></AppShell>;
  if (error && !events) return <AppShell><Header title="Activity & audit" subtitle="Inspect a verifiable record of payment decisions and Stellar evidence." /><ErrorPanel message={error} onRetry={() => window.location.reload()} /></AppShell>;
  return <AppShell><Header title="Activity & audit" subtitle="Inspect a verifiable record of payment decisions and Stellar evidence." />{error && <div className="inline-error">{error}</div>}<section className="panel panel-pad"><div className="panel-heading"><div><h2>Audit trail</h2><p>{events?.length || 0} persisted event{events?.length === 1 ? "" : "s"}</p></div><button className="button secondary" onClick={exportCsv}><Download size={15} />Export CSV</button></div>{events?.length ? <div className="audit-table"><div className="table-header audit-head"><span>Timestamp</span><span>Event</span><span>Details</span><span>Source</span><span>Stellar evidence</span></div>{events.map((event) => { const hash = payloadHash(event.payload); return <div className="table-row audit-row" key={event.id}><span>{formatDate(event.occurredAt)}</span><div><strong>{event.eventType.replaceAll("_", " ")}</strong><p>{event.actorName || event.entityType}</p></div><span>{event.entityId ? event.entityId.slice(0, 8) : "—"}</span><StatusPill status={event.source} /><span>{hash ? <a className="hash-link" href={`https://stellar.expert/explorer/testnet/tx/${hash}`} target="_blank" rel="noreferrer">{hash.slice(0, 8)}… <ExternalLink size={12} /></a> : "—"}</span></div>; })}</div> : <div className="empty-state"><FileClock size={24} style={{ marginBottom: 8 }} /><p>No audit events have been recorded yet.</p></div>}</section></AppShell>;
}
