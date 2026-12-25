"use client";

import {
  BarChart3,
  CalendarRange,
  CircleAlert,
  Download,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityTransaction,
  Allocation,
  TreasuryActivity,
  TreasuryOverview,
  allocationAvailable,
  apiGet,
  asBigInt,
  formatMoney,
  formatNumber,
  networkLabel,
} from "../../lib/api";
import { shareUsed } from "../../lib/share";
import { useWorkspace } from "../../lib/workspace";
import { AppShell } from "../navigation";
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";

function csvValue(value: unknown): string {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCsv(filename: string, rows: unknown[][]): void {
  const blob = new Blob([rows.map((row) => row.map(csvValue).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const { profile } = useWorkspace();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [activity, setActivity] = useState<TreasuryActivity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [generatedAt, setGeneratedAt] = useState<Date | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    Promise.all([
      apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal),
      apiGet<TreasuryActivity>("/api/v1/payment-history", controller.signal),
    ])
      .then(([treasury, currentActivity]) => {
        setOverview(treasury);
        setActivity(currentActivity);
        setGeneratedAt(new Date());
      })
      .catch((reason: unknown) => {
        if ((reason as { name?: string }).name !== "AbortError") {
          setError(reason instanceof Error ? reason.message : "Could not generate reports");
        }
      });
    return () => controller.abort();
  }, [retry]);

  const totals = useMemo(() => {
    const allocations = overview?.allocations || [];
    return {
      capacity: allocations.reduce((sum, item) => sum + asBigInt(item.limitAmount), 0n),
      available: allocations.reduce((sum, item) => sum + allocationAvailable(item), 0n),
      reserved: allocations.reduce((sum, item) => sum + asBigInt(item.reservedAmount), 0n),
      spent: allocations.reduce((sum, item) => sum + asBigInt(item.spentAmount), 0n),
    };
  }, [overview]);

  const title = "Reports";
  const subtitle = "View and download a simple summary of your money.";

  if (error) {
    return <AppShell><Header eyebrow="Asgard / Reports" title={title} subtitle={subtitle} /><ErrorPanel message={error} onRetry={() => setRetry((value) => value + 1)} /></AppShell>;
  }
  if (!overview || !activity) {
    return <AppShell><Header eyebrow="Asgard / Reports" title={title} subtitle={subtitle} /><LoadingPanel label="Making your reports…" /></AppShell>;
  }

  const { asset } = overview;
  const orgName = profile.organizationName || "Your workspace";
  const dateStamp = new Date().toISOString().slice(0, 10);
  const transactions: ActivityTransaction[] = activity.transactions || [];
  const months = activity.months || [];

  function exportAllocationReport() {
    if (!overview) return;
    const rows: unknown[][] = [
      ["Budget report", `${profile.organizationName || "Workspace"} · ${networkLabel(overview.treasury.network)}`],
      ["Generated", new Date().toISOString()],
      [],
      ["Allocation", "Description", "Budget", "Available", "Reserved", "Spent", "Reserve floor", "Status", "Asset"],
      ...overview.allocations.map((allocation: Allocation) => [
        allocation.name,
        allocation.description || "",
        formatNumber(allocation.limitAmount, asset.decimals),
        formatNumber(allocationAvailable(allocation), asset.decimals),
        formatNumber(allocation.reservedAmount, asset.decimals),
        formatNumber(allocation.spentAmount, asset.decimals),
        formatNumber(allocation.protectedReserveFloor, asset.decimals),
        allocation.status,
        asset.code,
      ]),
    ];
    downloadCsv(`asgard-allocation-report-${dateStamp}.csv`, rows);
  }

  function exportActivityReport() {
    const rows: unknown[][] = [
      ["Payment history report", profile.organizationName || "Workspace"],
      ["Generated", new Date().toISOString()],
      [],
      ["Month", "Paid", "Held", "Coin"],
      ...months.map((month) => [
        month.month,
        formatNumber(month.settledAmount, asset.decimals),
        formatNumber(month.committedAmount, asset.decimals),
        asset.code,
      ]),
      [],
      ["Payments", profile.organizationName || "Workspace"],
      ["Date", "What for", "Status", "Amount", "Coin", "Budget", "Who was paid", "Stellar link"],
      ...transactions.map((transaction) => [
        transaction.occurredAt,
        transaction.purpose,
        transaction.status,
        formatNumber(transaction.amount, asset.decimals),
        asset.code,
        transaction.allocationName || "No budget",
        transaction.recipientName || "",
        transaction.transactionHash || "",
      ]),
    ];
    downloadCsv(`asgard-activity-report-${dateStamp}.csv`, rows);
  }

  return (
    <AppShell>
      <Header eyebrow="Asgard / Reports" title={title} subtitle={subtitle} />

      <section className="report-hero panel panel-pad">
        <div className="report-hero-copy">
          <div className="eyebrow eyebrow-mint">Your report</div>
          <h2>{orgName} money report</h2>
          <p>
            {networkLabel(overview.treasury.network)} · {asset.code} · made{" "}
            {generatedAt ? generatedAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "just now"}
          </p>
        </div>
        <div className="toolbar-actions report-actions">
          <button type="button" className="btn btn-secondary btn-small" onClick={() => setRetry((value) => value + 1)}>
            <RefreshCw size={14} aria-hidden="true" />Refresh
          </button>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => window.print()}>
            <Printer size={14} aria-hidden="true" />Print or save as PDF
          </button>
          <button type="button" className="btn btn-primary btn-small" onClick={exportAllocationReport}>
            <Download size={14} aria-hidden="true" />Download budget sheet
          </button>
        </div>
      </section>

      <div className="report-grid">
        <section className="panel panel-pad report-summary">
          <div className="panel-heading">
            <div>
              <h2>Money summary</h2>
              <p>A quick look at your {overview.allocations.length} budget{overview.allocations.length === 1 ? "" : "s"}</p>
            </div>
            <span className="panel-glyph"><Wallet size={20} aria-hidden="true" /></span>
          </div>
          <div className="report-stats">
            <div className="report-stat report-stat-primary">
              <span>Total budget</span>
              <strong>{formatMoney(totals.capacity, asset.decimals, asset.code)}</strong>
            </div>
            <div className="report-stat">
              <span>Left to spend</span>
              <strong>{formatMoney(totals.available, asset.decimals, asset.code)}</strong>
            </div>
            <div className="report-stat">
              <span>Held</span>
              <strong>{formatMoney(totals.reserved, asset.decimals, asset.code)}</strong>
            </div>
            <div className="report-stat">
              <span>Money spent</span>
              <strong>{formatMoney(totals.spent, asset.decimals, asset.code)}</strong>
            </div>
          </div>
          <div className="detail-section">
            <h3>Budgets</h3>
            <div className="report-table">
              <div className="table-header report-row">
                <span>Budget</span><span>Total</span><span>Left</span><span>Used</span>
              </div>
              {overview.allocations.map((allocation) => {
                const limit = asBigInt(allocation.limitAmount);
                const committed = asBigInt(allocation.reservedAmount) + asBigInt(allocation.spentAmount);
                const share = shareUsed(committed, limit);
                return (
                  <div className="table-row report-row labelled" key={allocation.id}>
                    <div>
                      <strong>{allocation.name}</strong>
                      <p>{share.label} used · {allocation.status}</p>
                    </div>
                    <span data-label="Total">{formatMoney(allocation.limitAmount, asset.decimals, asset.code)}</span>
                    <span data-label="Left" style={{ color: "var(--mint)" }}>{formatMoney(allocationAvailable(allocation), asset.decimals, asset.code)}</span>
                    <span data-label="Used">{formatMoney(committed, asset.decimals, asset.code)}</span>
                  </div>
                );
              })}
              {overview.allocations.length === 0 && <div className="empty-state compact">No budgets have been set up yet.</div>}
            </div>
          </div>
        </section>

        <section className="panel panel-pad">
          <div className="panel-heading">
            <div>
              <h2>Spending by month</h2>
              <p>Money paid and held in the last six months</p>
            </div>
            <CalendarRange size={20} color="#b892ff" aria-hidden="true" />
          </div>
          {months.length ? (
            <>
              <div className="monthly-list">
                {months.map((month) => (
                  <div className="monthly-row" key={month.month}>
                    <span className="monthly-label">{month.month}</span>
                    <div className="monthly-values">
                      <span><i className="dot" />{formatMoney(month.settledAmount, asset.decimals, asset.code)}</span>
                      <span><i className="dot violet" />{formatMoney(month.committedAmount, asset.decimals, asset.code)}</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="legend">
                <span><i className="dot" />Paid</span>
                <span><i className="dot violet" />Held</span>
              </div>
            </>
          ) : (
            <div className="empty-state compact">No spending has been recorded yet.</div>
          )}
          <div className="detail-section">
            <div className="panel-heading compact-heading">
              <div>
                <h3>Payments</h3>
                <p>{transactions.length} payment{transactions.length === 1 ? "" : "s"} so far</p>
              </div>
              <button type="button" className="btn btn-secondary btn-small" onClick={exportActivityReport} disabled={!months.length && !transactions.length}>
                <FileSpreadsheet size={14} aria-hidden="true" />Download payment sheet
              </button>
            </div>
            {transactions.length ? (
              <div className="mini-transaction-list">
                {transactions.slice(0, 6).map((transaction) => (
                  <div className="mini-transaction" key={transaction.id}>
                    <div>
                      <strong>{transaction.purpose}</strong>
                      <span>{transaction.recipientName || "No recipient"} · {transaction.allocationName || "No budget"}</span>
                    </div>
                    <div>
                      <strong>{formatMoney(transaction.amount, asset.decimals, asset.code)}</strong>
                      <StatusPill status={transaction.status} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state compact">
                <BarChart3 size={20} aria-hidden="true" />
                <p>No payments have been made yet.</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="panel panel-pad report-note">
        <CircleAlert size={17} aria-hidden="true" />
        <p>
          These numbers come straight from your live workspace. Nothing here is a sample. Press Refresh to get the latest numbers.
        </p>
      </section>
    </AppShell>
  );
}
