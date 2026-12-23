"use client";

import { ArrowUpRight, Check, CircleAlert, ExternalLink, FolderKanban, Info, LockKeyhole, Search, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ActivityTransaction, Allocation, AllocationDetails, ApprovalQueueItem, TreasuryActivity, TreasuryOverview, apiGet, asBigInt, formatDate, formatMoney } from "../lib/api";
import { AppShell, ConnectWalletPanel, UserChip } from "./navigation";
import { useWallet } from "../lib/wallet";

export function Header({ title, subtitle }: { title: string; subtitle: string }) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [results, setResults] = useState<Array<{ label: string; detail: string; href: string }>>([]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); document.getElementById("workspace-search")?.focus(); }
      if (event.key === "Escape") setSearchOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!query.trim()) { setResults([]); return; }
    const controller = new AbortController();
    Promise.all([apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal), apiGet<TreasuryActivity>("/api/v1/activity", controller.signal)]).then(([treasury, activity]) => {
      const value = query.toLowerCase();
      setResults([
        ...treasury.allocations.filter((item) => `${item.name} ${item.description || ""}`.toLowerCase().includes(value)).map((item) => ({ label: item.name, detail: "Budget allocation", href: `/allocations?id=${item.id}` })),
        ...activity.transactions.filter((item) => `${item.purpose} ${item.recipientName || ""} ${item.allocationName || ""}`.toLowerCase().includes(value)).map((item) => ({ label: item.purpose, detail: `${item.recipientName || "Payment"} · ${item.status}`, href: "/activity" })),
      ].slice(0, 8));
    }).catch(() => setResults([]));
    return () => controller.abort();
  }, [query]);
  return <div className="topbar"><div><div className="eyebrow">Asgard / Treasury control</div><h1>{title}</h1><p className="subtitle">{subtitle}</p></div><div className="header-actions"><div className="search-wrap"><Search size={16} /><input id="workspace-search" value={query} onFocus={() => setSearchOpen(true)} onChange={(event) => setQuery(event.target.value)} onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)} placeholder="Search budgets or payments" aria-label="Search budgets or payments" /><kbd>⌘ K</kbd>{searchOpen && query.trim() && <div className="search-results">{results.length ? results.map((item, index) => <Link key={`${item.href}-${index}`} href={item.href} onClick={() => setSearchOpen(false)}><strong>{item.label}</strong><span>{item.detail}</span></Link>) : <p>No matching budgets or payments</p>}</div>}</div><UserChip /></div></div>;
}

export function LoadingPanel({ label = "Loading live treasury state…" }: { label?: string }) {
  return <div className="panel panel-pad"><div className="skeleton" style={{ width: "34%", marginBottom: 12 }} /><div className="skeleton" style={{ width: "70%" }} /><p className="responsive-note">{label}</p></div>;
}

export function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="panel panel-pad error-state"><div className="error-icon"><CircleAlert size={21} /></div><div><strong>We couldn’t load this workspace</strong><p>{message}</p><button className="button secondary" style={{ marginTop: 14 }} onClick={onRetry}>Retry</button></div></div>;
}

export function StatusPill({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const className = normalized.includes("settled") ? "status-settled" : normalized.includes("fail") || normalized.includes("reject") || normalized.includes("expir") ? "status-failed" : "status-pending";
  return <span className={`status-pill ${className}`}>{status.replaceAll("_", " ")}</span>;
}

function allocationAvailable(item: Allocation): bigint {
  const available = asBigInt(item.limitAmount) - asBigInt(item.reservedAmount) - asBigInt(item.spentAmount) - asBigInt(item.protectedReserveFloor);
  return available > 0n ? available : 0n;
}

function AllocationCard({ allocation, code, decimals }: { allocation: Allocation; code: string; decimals: number }) {
  const limit = asBigInt(allocation.limitAmount);
  const committed = asBigInt(allocation.reservedAmount) + asBigInt(allocation.spentAmount);
  const percentage = limit > 0n ? Math.min(100, Number((committed * 100n) / limit)) : 0;
  return <Link href={`/allocations?id=${allocation.id}`} className="allocation-row">
    <div className="allocation-icon"><FolderKanban size={19} /></div>
    <div><strong>{allocation.name}</strong><p>{allocation.description || "No description provided"}</p></div>
    <div className="allocation-amount"><strong>{formatMoney(limit, decimals, code)}</strong><span>{formatMoney(allocationAvailable(allocation), decimals, code)} available</span><div className="progress"><span style={{ width: `${percentage}%` }} /></div><div className="progress-label"><span>{percentage}% committed</span><ArrowUpRight size={13} /></div></div>
  </Link>;
}

function Kpi({ label, value, code, decimals, tone }: { label: string; value: bigint; code: string; decimals: number; tone?: "primary" }) {
  return <div className={`panel kpi${tone === "primary" ? " kpi-primary" : ""}`}><span className="kpi-label">{label}</span><strong className="kpi-value">{formatMoney(value, decimals, code)}</strong><span className="kpi-meta">{tone === "primary" ? "Allocated capacity from configured budgets" : "Derived from persisted treasury state"}</span></div>;
}

function ActivityChart({ activity, decimals, code }: { activity: TreasuryActivity; decimals: number; code: string }) {
  const max = Math.max(1, ...activity.months.flatMap((month) => [Number(asBigInt(month.settledAmount)), Number(asBigInt(month.committedAmount))]));
  if (activity.months.length === 0) return <div className="empty-state">No monthly activity has been recorded yet.</div>;
  return <>
    <div className="activity-chart" aria-label="Monthly settlement activity chart">
      {activity.months.map((month) => <div className="chart-column" key={month.month} title={`${month.month}: ${formatMoney(month.settledAmount, decimals, code)} settled, ${formatMoney(month.committedAmount, decimals, code)} committed`}><span className="chart-bar" style={{ height: `${Math.max(3, Number(asBigInt(month.settledAmount)) / max * 100)}%` }} /><span className="chart-bar secondary" style={{ height: `${Math.max(3, Number(asBigInt(month.committedAmount)) / max * 100)}%` }} /><span className="chart-label">{month.month}</span></div>)}
    </div>
    <div className="legend"><span><i className="dot" />Settled</span><span><i className="dot violet" />Committed</span></div>
  </>;
}

function TransactionList({ transactions, decimals, code }: { transactions: ActivityTransaction[]; decimals: number; code: string }) {
  if (transactions.length === 0) return <div className="empty-state">No payment requests have been recorded yet. Completed transactions will appear here after the API records them.</div>;
  return <div className="transaction-list">{transactions.slice(0, 5).map((transaction) => <div className="transaction-row" key={transaction.id}><div className="transaction-icon"><ArrowUpRight size={16} /></div><div><strong>{transaction.purpose}</strong><span>{transaction.allocationName || "Unallocated"} · {transaction.recipientName || "Recipient unavailable"} · {formatDate(transaction.occurredAt)}</span></div><div className="transaction-amount"><strong>{formatMoney(transaction.amount, decimals, code)}</strong><StatusPill status={transaction.status} /></div></div>)}</div>;
}

function PolicyPanel({ allocations, details }: { allocations: Allocation[]; details: AllocationDetails | null }) {
  const protectedCount = allocations.filter((allocation) => asBigInt(allocation.protectedReserveFloor) > 0n).length;
  return <div className="panel panel-pad policy-panel"><div className="panel-heading"><div><h2>Policy guardrails</h2><p>{details ? `${details.allocation.name} · policy v${details.policy?.version ?? "not configured"}` : "Persisted controls protecting every allocation"}</p></div><ShieldCheck size={22} color="#d5a6ff" /></div>{details?.policy ? <div className="policy-list"><div className="policy-item"><Check size={16} /><span>Single-payment limit is {formatMoney(details.policy.maxSinglePaymentAmount, 7, "USDC")}.</span></div><div className="policy-item"><Check size={16} /><span>{details.policy.requiresApproval ? "Human approval is required before settlement." : "Approval is not required by this allocation."}</span></div><div className="policy-item"><Check size={16} /><span>{details.policy.enforceReserveFloor ? "Protected reserve floor is enforced on-chain." : "Protected reserve floor enforcement is disabled."}</span></div></div> : <div className="empty-state">Select an allocation to inspect its policy configuration. {allocations.length} allocation{allocations.length === 1 ? "" : "s"} loaded; {protectedCount} protect a reserve floor.</div>}</div>;
}

export function OverviewPage() {
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [activity, setActivity] = useState<TreasuryActivity | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<AllocationDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const { address, ready } = useWallet();
  const [approvals, setApprovals] = useState<ApprovalQueueItem[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal), apiGet<TreasuryActivity>("/api/v1/activity", controller.signal)])
      .then(([treasury, currentActivity]) => { setOverview(treasury); setActivity(currentActivity); setError(null); })
      .catch((reason: unknown) => { if ((reason as { name?: string }).name !== "AbortError") setError(reason instanceof Error ? reason.message : "Could not load treasury data"); });
    return () => controller.abort();
  }, [retry]);
  useEffect(() => {
    const first = overview?.allocations[0];
    if (!first) return;
    const controller = new AbortController();
    apiGet<AllocationDetails>(`/api/v1/allocations/${first.id}`, controller.signal).then(setSelectedDetails).catch(() => setSelectedDetails(null));
    return () => controller.abort();
  }, [overview]);
  useEffect(() => {
    if (!ready || !address) { setApprovals(null); return; }
    const controller = new AbortController();
    apiGet<ApprovalQueueItem[]>("/api/v1/approvals", controller.signal).then(setApprovals).catch(() => setApprovals([]));
    return () => controller.abort();
  }, [ready, address]);
  return <AppShell><Header title="Good day Admin" subtitle="Your treasury overview, reconciled from Asgard’s live API state." />{error ? <ErrorPanel message={error} onRetry={() => setRetry((value) => value + 1)} /> : !overview || !activity ? <LoadingPanel /> : <>
    <section className="kpi-grid" aria-label="Treasury balances"><Kpi label="Total Treasury" value={overview.allocations.reduce((sum, item) => sum + asBigInt(item.limitAmount), 0n)} code={overview.asset.code} decimals={overview.asset.decimals} tone="primary" /><Kpi label="Available" value={overview.allocations.reduce((sum, item) => sum + allocationAvailable(item), 0n)} code={overview.asset.code} decimals={overview.asset.decimals} /><Kpi label="Reserved" value={overview.allocations.reduce((sum, item) => sum + asBigInt(item.reservedAmount), 0n)} code={overview.asset.code} decimals={overview.asset.decimals} /><Kpi label="Spent this month" value={overview.allocations.reduce((sum, item) => sum + asBigInt(item.spentAmount), 0n)} code={overview.asset.code} decimals={overview.asset.decimals} /></section>
    <div className="overview-grid"><section className="panel panel-pad"><div className="panel-heading"><div><h2>Budget allocations</h2><p>Manage project and operational budgets</p></div><Link href="/allocations" className="button">+ New allocation</Link></div><div className="allocation-list">{overview.allocations.length ? overview.allocations.map((allocation) => <AllocationCard key={allocation.id} allocation={allocation} code={overview.asset.code} decimals={overview.asset.decimals} />) : <div className="empty-state">No allocations are configured for this treasury.</div>}</div></section><section className="panel panel-pad ai-panel"><div className="panel-heading"><div><h2>Payment controls</h2><p>Review policy and settlement readiness</p></div><ShieldCheck size={21} color="#87efcd" /></div><div className="control-summary"><span className="control-summary-icon"><LockKeyhole size={18} /></span><div><strong>{selectedDetails?.allocation.name || "Treasury policy"}</strong><p>{selectedDetails?.policy ? `Single payment limit: ${formatMoney(selectedDetails.policy.maxSinglePaymentAmount, overview.asset.decimals, overview.asset.code)}` : "Select an allocation to inspect its policy"}</p></div></div><div className="control-checks"><span><Check size={15} /> {selectedDetails?.policy?.requiresApproval ? "Human approval required" : "Approval policy from configured allocation"}</span><span><Check size={15} /> {overview.allocations.length} active budget allocations</span><span><Check size={15} /> {address ? `${approvals?.length ?? 0} requests awaiting review` : "Connect a wallet to review requests"}</span></div><Link href="/approvals" className="button full-button">Review approvals <ArrowUpRight size={14} /></Link></section></div>
    <div className="overview-lower"><section className="panel panel-pad"><div className="panel-heading"><div><h2>Transaction activity</h2><p>Amounts grouped from persisted payment requests</p></div></div><ActivityChart activity={activity} decimals={overview.asset.decimals} code={overview.asset.code} /></section><section className="panel panel-pad"><div className="panel-heading"><div><h2>Pending payment review</h2><p>{address ? `${approvals?.length ?? 0} request${approvals?.length === 1 ? "" : "s"} need attention` : "Connect a wallet to review requests"}</p></div><Link href="/activity" className="button secondary">View all <ArrowUpRight size={14} /></Link></div>{address ? <TransactionList transactions={activity.transactions} decimals={overview.asset.decimals} code={overview.asset.code} /> : <ConnectWalletPanel />}</section></div>
  </>}</AppShell>;
}

export function AllocationsPage() {
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState<AllocationDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal).then((data) => {
      setOverview(data);
      const requestedId = new URLSearchParams(window.location.search).get("id");
      setSelectedId((current) => current || data.allocations.find((allocation) => allocation.id === requestedId)?.id || data.allocations[0]?.id || null);
    }).catch((reason: unknown) => { if ((reason as { name?: string }).name !== "AbortError") setError(reason instanceof Error ? reason.message : "Could not load allocations"); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    apiGet<AllocationDetails>(`/api/v1/allocations/${selectedId}`, controller.signal).then(setDetails).catch((reason: unknown) => { if ((reason as { name?: string }).name !== "AbortError") setError(reason instanceof Error ? reason.message : "Could not load allocation details"); });
    return () => controller.abort();
  }, [selectedId]);
  if (error) return <AppShell><Header title="Budgets & allocations" subtitle="Inspect live budget state and policy controls." /><ErrorPanel message={error} onRetry={() => window.location.reload()} /></AppShell>;
  if (!overview) return <AppShell><Header title="Budgets & allocations" subtitle="Inspect live budget state and policy controls." /><LoadingPanel /></AppShell>;
  const total = overview.allocations.reduce((sum, item) => sum + asBigInt(item.limitAmount), 0n);
  return <AppShell><Header title="Budgets & allocations" subtitle="Inspect live budget state and policy controls." /><div className="allocation-layout"><section className="panel panel-pad"><div className="panel-heading"><div><h2>Allocations ({overview.allocations.length})</h2><p>Budgets are loaded from PostgreSQL and remain the source for this view.</p></div><button className="button" disabled aria-disabled="true">New allocation</button></div><div className="allocation-table"><div className="table-header"><span>Allocation</span><span>Budget</span><span>Available</span><span>Reserved</span><span>Spent</span></div>{overview.allocations.map((allocation) => { const selected = allocation.id === selectedId; return <button key={allocation.id} className={`table-row${selected ? " selected" : ""}`} onClick={() => setSelectedId(allocation.id)}><div style={{ textAlign: "left" }}><strong>{allocation.name}</strong><p>{allocation.description || "No description"}</p></div><span>{formatMoney(allocation.limitAmount, overview.asset.decimals, overview.asset.code)}</span><span style={{ color: "var(--mint)" }}>{formatMoney(allocationAvailable(allocation), overview.asset.decimals, overview.asset.code)}</span><span>{formatMoney(allocation.reservedAmount, overview.asset.decimals, overview.asset.code)}</span><span>{formatMoney(allocation.spentAmount, overview.asset.decimals, overview.asset.code)}</span></button>; })}</div><div className="detail-section"><h2>Capacity distribution</h2><p className="subtitle">{formatMoney(total, overview.asset.decimals, overview.asset.code)} across configured allocations</p><div className="allocation-list" style={{ marginTop: 14 }}>{overview.allocations.map((allocation) => <AllocationCard key={allocation.id} allocation={allocation} code={overview.asset.code} decimals={overview.asset.decimals} />)}</div></div></section><section className="panel panel-pad">{details ? <><div className="panel-heading"><div><div className="eyebrow">Selected allocation</div><h2>{details.allocation.name}</h2><p>{details.allocation.description || "No description provided"}</p></div><StatusPill status={details.allocation.status} /></div><div className="detail-stat-grid"><div className="detail-stat"><span>Total budget</span><strong>{formatMoney(details.allocation.limitAmount, overview.asset.decimals, overview.asset.code)}</strong></div><div className="detail-stat"><span>Available</span><strong style={{ color: "var(--mint)" }}>{formatMoney(allocationAvailable(details.allocation), overview.asset.decimals, overview.asset.code)}</strong></div><div className="detail-stat"><span>Reserved</span><strong>{formatMoney(details.allocation.reservedAmount, overview.asset.decimals, overview.asset.code)}</strong></div><div className="detail-stat"><span>Spent</span><strong>{formatMoney(details.allocation.spentAmount, overview.asset.decimals, overview.asset.code)}</strong></div></div><div className="detail-section"><h3>Policy configuration</h3>{details.policy ? <div className="policy-list" style={{ marginTop: 12 }}><div className="policy-item"><LockKeyhole size={16} /><span>Version {details.policy.version} · max single payment {formatMoney(details.policy.maxSinglePaymentAmount, overview.asset.decimals, overview.asset.code)}</span></div><div className="policy-item"><Check size={16} /><span>{details.policy.requiresApproval ? "Approval required" : "Approval not required"}</span></div><div className="policy-item"><Check size={16} /><span>{details.policy.enforceReserveFloor ? `Reserve floor enforced: ${formatMoney(details.allocation.protectedReserveFloor, overview.asset.decimals, overview.asset.code)}` : "Reserve floor not enforced"}</span></div></div> : <div className="empty-state">No policy configuration is returned for this allocation.</div>}</div><div className="detail-section"><h3>Permitted categories</h3><div className="tag-list">{details.categories.length ? details.categories.map((category) => <span className="tag" key={category.key}>{category.name}</span>) : <span className="responsive-note">No categories configured.</span>}</div></div><div className="detail-section"><h3>Approved recipients ({details.recipients.length})</h3><div className="recipient-list">{details.recipients.length ? details.recipients.map((recipient) => <div className="recipient" key={recipient.id}><div><strong>{recipient.displayName}</strong><small>{recipient.stellarAddress.slice(0, 6)}…{recipient.stellarAddress.slice(-6)}</small></div><StatusPill status={recipient.approved ? "Approved" : "Not approved"} /></div>) : <div className="empty-state">No recipients configured.</div>}</div></div></> : <div className="empty-state">Select an allocation to inspect its policy, categories, and recipients.</div>}</section></div></AppShell>;
}
