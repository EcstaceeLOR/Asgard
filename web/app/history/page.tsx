"use client";

import { CircleAlert, Download, ExternalLink, FileClock, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  AuditRecord,
  apiGet,
  formatDateTime,
  formatMoney,
  shortHash,
  stellarExplorerUrl,
} from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import { AppShell } from "../navigation";
import { ErrorPanel, Header, LoadingPanel, SignInPanel } from "../components";

function humanize(value: string): string {
  const text = value
    .replaceAll("settlement", "payment")
    .replace(/([a-z])([A-Z])/g, (_, before: string, after: string) => `${before} ${after.toLowerCase()}`)
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function sourceLabel(value: string): string {
  const normalized = value.toLowerCase();
  if (normalized === "api") return "App";
  if (normalized === "worker") return "Auto";
  if (normalized === "soroban") return "Contract";
  if (normalized === "stellar") return "Stellar";
  return humanize(value);
}

function payloadHash(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const value = (payload as Record<string, unknown>).transactionHash;
  return typeof value === "string" && value.length > 10 ? value : null;
}

const MONEY = /amount|limit$|payment$/i;

/** What changed, in words. Identifiers and nested data are left out, and money is written as money. */
function payloadSummary(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "—";
  const parts = Object.entries(payload).flatMap(([key, value]) => {
    if (typeof value !== "string" && typeof value !== "number") return [];
    const text = String(value);
    if (!text.trim() || /hash|id$|key$|url|address|version|ledger/i.test(key) || /^[0-9a-f-]{32,}$/i.test(text)) return [];
    if (MONEY.test(key) && /^\d+$/.test(text)) return [`${humanize(key)}: ${formatMoney(text, 7, "USDC")}`];
    return [["reason", "name"].includes(key) ? text : `${humanize(key)}: ${/^\d{4}-\d\d-\d\dT/.test(text) ? formatDateTime(text) : text.replaceAll("_", " ")}`];
  });
  return parts.slice(0, 4).join(" · ") || "—";
}

function csvValue(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

export default function ActivityPage() {
  const { actorId, hydrated } = useWorkspace();
  const [events, setEvents] = useState<AuditRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [retry, setRetry] = useState(0);

  async function load() {
    try {
      const data = await apiGet<AuditRecord[]>("/api/v1/audit");
      setEvents(Array.isArray(data) ? data : []);
      setLoadError(null);
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : "Could not load history");
    }
  }

  useEffect(() => {
    if (!hydrated) return;
    if (!actorId) {
      setEvents(null);
      setLoadError(null);
      return;
    }
    void load();
  }, [hydrated, actorId, retry]);

  const sources = useMemo(() => Array.from(new Set((events || []).map((event) => event.source))), [events]);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (events || []).filter((event) => {
      if (source !== "all" && event.source !== source) return false;
      if (!term) return true;
      return `${event.eventType} ${event.entityType} ${event.actorName || ""} ${payloadSummary(event.payload)}`.toLowerCase().includes(term);
    });
  }, [events, query, source]);

  function exportCsv() {
    if (!filtered.length) return;
    const rows = [
      ["Time", "What happened", "Item", "From", "Who", "Details", "Stellar link"],
      ...filtered.map((event) => [
        event.occurredAt,
        humanize(event.eventType),
        humanize(event.entityType),
        sourceLabel(event.source),
        event.actorName || "",
        payloadSummary(event.payload),
        payloadHash(event.payload) || "",
      ]),
    ];
    const blob = new Blob([rows.map((row) => row.map(csvValue).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `asgard-history-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const title = "History";
  const subtitle = "See everything that happened in your workspace.";

  if (!hydrated) {
    return <AppShell><Header eyebrow="Asgard / History" title={title} subtitle={subtitle} /><LoadingPanel label="Loading history…" /></AppShell>;
  }
  if (!actorId) {
    return <AppShell><Header eyebrow="Asgard / History" title={title} subtitle={subtitle} /><SignInPanel what="your history" /></AppShell>;
  }
  if (!events && !loadError) {
    return <AppShell><Header eyebrow="Asgard / History" title={title} subtitle={subtitle} /><LoadingPanel label="Loading history…" /></AppShell>;
  }
  if (loadError && !events) {
    return <AppShell><Header eyebrow="Asgard / History" title={title} subtitle={subtitle} /><ErrorPanel message={loadError} onRetry={() => setRetry((value) => value + 1)} /></AppShell>;
  }

  return (
    <AppShell>
      <Header eyebrow="Asgard / History" title={title} subtitle={subtitle} />
      {loadError && <div className="inline-error" role="alert"><CircleAlert size={15} aria-hidden="true" /><span>{loadError}</span></div>}
      <section className="panel panel-pad">
        <div className="panel-heading">
          <div>
            <h2>All activity</h2>
            <p>Showing {filtered.length} of {events?.length || 0} item{events?.length === 1 ? "" : "s"}</p>
          </div>
          <div className="toolbar-actions">
            <button type="button" className="btn btn-secondary btn-small" onClick={() => setRetry((value) => value + 1)}>
              <RefreshCw size={14} aria-hidden="true" />Refresh
            </button>
            <button type="button" className="btn btn-primary btn-small" onClick={exportCsv} disabled={!filtered.length}>
              <Download size={14} aria-hidden="true" />Download list
            </button>
          </div>
        </div>
        {events && events.length > 0 && (
          <div className="table-toolbar">
            <input
              className="input compact search-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search history…"
              aria-label="Search history"
            />
            <select className="input compact" value={source} onChange={(event) => setSource(event.target.value)} aria-label="Filter by source">
              <option value="all">All places</option>
              {sources.map((item) => <option key={item} value={item}>{sourceLabel(item)}</option>)}
            </select>
          </div>
        )}
        {filtered.length ? (
          <div className="audit-table">
            <div className="table-header audit-head">
              <span>Time</span><span>Event</span><span>Details</span><span>From</span><span>Stellar link</span>
            </div>
            {filtered.map((event) => {
              const hash = payloadHash(event.payload);
              return (
                <div className="table-row audit-row" key={event.id}>
                  <span className="date-cell">{formatDateTime(event.occurredAt)}</span>
                  <div>
                    <strong>{humanize(event.eventType)}</strong>
                    <p>{event.actorName || humanize(event.entityType)}</p>
                  </div>
                  <div>
                    <span>{payloadSummary(event.payload)}</span>
                  </div>
                  <span className={`status-pill ${event.source === "stellar" || event.source === "soroban" ? "status-settled" : "status-neutral"}`}>{sourceLabel(event.source)}</span>
                  <span>
                    {hash ? (
                      <a className="hash-link" href={stellarExplorerUrl("testnet", "tx", hash)} target="_blank" rel="noreferrer" title={hash}>
                        {shortHash(hash)} <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    ) : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <FileClock size={24} aria-hidden="true" />
            <strong>{events?.length ? "No results match your search" : "No history yet"}</strong>
            <p>{events?.length ? "Try a different word or source." : "Payments, approvals, and other actions will appear here as you use Asgard."}</p>
          </div>
        )}
      </section>
    </AppShell>
  );
}
