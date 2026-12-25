"use client";

import {
  ArrowUpRight,
  Check,
  CircleAlert,
  FolderKanban,
  LockKeyhole,
  Plus,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ActivityTransaction,
  Allocation,
  AllocationDetails,
  Directory,
  TreasuryActivity,
  TreasuryOverview,
  allocationAvailable,
  apiGet,
  asBigInt,
  formatCompact,
  formatDate,
  formatMoney,
  networkLabel,
} from "../lib/api";
import { AskAsgard } from "./agent/ask";
import { ApprovalRule } from "./approval-rule";
import { shareUsed } from "../lib/share";
import { useWorkspace, WalletControl } from "../lib/workspace";
import { AppShell, NotificationLink, SearchButton } from "./navigation";

export function Header({
  title,
  subtitle,
  eyebrow = "Asgard / Overview",
  children,
}: {
  title: ReactNode;
  subtitle?: string;
  eyebrow?: string;
  /** Shown between the title and the subtitle. */
  children?: ReactNode;
}) {
  const { profile } = useWorkspace();
  const name = profile.operatorName || "Admin";
  const initial = name.trim().charAt(0).toUpperCase() || "A";
  return (
    <header className="topbar">
      <div className="topbar-copy">
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {children}
        {subtitle && <p className="subtitle">{subtitle}</p>}
      </div>
      <div className="topbar-actions">
        <SearchButton />
        <NotificationLink />
        <WalletControl />
        <div className="profile-avatar" title={`${name}${profile.operatorRole ? ` · ${profile.operatorRole}` : ""}`}>
          <span>{initial}</span>
          <div className="profile-avatar-copy">
            <strong>{name}</strong>
            <small>{profile.operatorRole || "Workspace owner"}</small>
          </div>
        </div>
      </div>
    </header>
  );
}

export function LoadingPanel({ label = "Loading your data…" }: { label?: string }) {
  return (
    <div className="panel panel-pad loading-panel" role="status" aria-live="polite">
      <div className="loading-rows">
        <div className="skeleton" style={{ width: "28%", height: 18 }} />
        <div className="skeleton" style={{ width: "64%" }} />
        <div className="skeleton" style={{ width: "46%" }} />
      </div>
      <p className="responsive-note">{label}</p>
    </div>
  );
}

export function SignInPanel({ what }: { what: string }) {
  const { connectWallet, connecting } = useWorkspace();
  return (
    <div className="panel panel-pad empty-state">
      <Wallet size={26} aria-hidden="true" />
      <h3>Connect your wallet to see {what}</h3>
      <p>Your wallet shows who you are in this workspace. We only read your public address, never your secret key.</p>
      <div className="empty-state-actions">
        <button type="button" className="btn btn-primary" onClick={connectWallet} disabled={connecting}>
          <Wallet size={15} aria-hidden="true" />{connecting ? "Connecting…" : "Connect wallet"}
        </button>
        <Link href="/settings" className="btn btn-ghost">Open settings</Link>
      </div>
    </div>
  );
}

export function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="panel panel-pad empty-state error-state" role="alert">
      <CircleAlert size={26} aria-hidden="true" />
      <h3>We could not load this page</h3>
      <p>{message}</p>
      <div className="empty-state-actions">
        <button type="button" className="btn btn-secondary" onClick={onRetry}>Try again</button>
        <Link href="/settings" className="btn btn-ghost">Open settings</Link>
      </div>
    </div>
  );
}

const STATUS_LABELS: Record<string, string> = {
  api: "App",
  worker: "Auto",
  soroban: "Contract",
  pending_approval: "Waiting for OK",
  pending: "Waiting",
  approved: "Approved",
  rejected: "Not approved",
  reserved: "Held",
  released: "Released",
  consumed: "Paid",
  settled: "Paid",
  expired: "Expired",
  failed: "Failed",
  cancelled: "Cancelled",
  active: "Active",
  paused: "Paused",
  executed: "Done",
  submitted: "Sent",
  recorded: "Saved",
  passed: "Passed",
  blocked: "Stopped",
};

export function StatusPill({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const className = normalized.includes("settled") || normalized.includes("approved") || normalized.includes("active") || normalized.includes("pass") || normalized.includes("consumed") || normalized.includes("executed")
    ? "status-settled"
    : normalized.includes("fail") || normalized.includes("reject") || normalized.includes("expir") || normalized.includes("cancel") || normalized.includes("block")
      ? "status-failed"
      : normalized.includes("api") || normalized.includes("stellar") || normalized.includes("soroban")
        ? "status-neutral"
        : "status-pending";
  const label = STATUS_LABELS[normalized] || status.replaceAll("_", " ");
  return <span className={`status-pill ${className}`}>{label}</span>;
}

function AllocationCard({ allocation, code, decimals }: { allocation: Allocation; code: string; decimals: number }) {
  const limit = asBigInt(allocation.limitAmount);
  const committed = asBigInt(allocation.reservedAmount) + asBigInt(allocation.spentAmount);
  const share = shareUsed(committed, limit);
  return (
    <Link href={`/allocations?id=${allocation.id}`} className="allocation-row">
      <div className="allocation-icon"><FolderKanban size={19} aria-hidden="true" /></div>
      <div className="allocation-copy">
        <strong>{allocation.name}</strong>
        <p>{allocation.description || "No description"}</p>
      </div>
      <div className="allocation-amount">
        <strong>{formatMoney(limit, decimals, code)}</strong>
        <span>{formatMoney(allocationAvailable(allocation), decimals, code)} left to spend</span>
        <div className="progress" aria-label={`${share.label} used`}>
          <span style={{ width: share.width }} />
        </div>
        <div className="progress-label">
          <span>{formatMoney(committed, decimals, code)} used · {share.label}</span>
          <ArrowUpRight size={13} aria-hidden="true" />
        </div>
      </div>
    </Link>
  );
}

function Kpi({
  label,
  value,
  code,
  decimals,
  meta,
  tone,
  icon,
}: {
  label: string;
  value: bigint;
  code: string;
  decimals: number;
  meta: string;
  tone?: "primary" | "mint";
  icon?: ReactNode;
}) {
  return (
    <div className={`panel kpi${tone === "primary" ? " kpi-primary" : ""}${tone === "mint" ? " kpi-mint" : ""}`}>
      <div className="kpi-top">
        <span className="kpi-label">{label}</span>
        {icon}
      </div>
      <strong className="kpi-value">{formatMoney(value, decimals, code)}</strong>
      <span className="kpi-meta">{meta}</span>
    </div>
  );
}

function ActivityChart({ activity, decimals, code }: { activity: TreasuryActivity; decimals: number; code: string }) {
  const months = activity.months || [];
  const max = Math.max(
    1,
    ...months.flatMap((month) => [Number(asBigInt(month.settledAmount)), Number(asBigInt(month.committedAmount))]),
  );
  const hasActivity = months.some((month) => asBigInt(month.settledAmount) > 0n || asBigInt(month.committedAmount) > 0n);
  if (months.length === 0) return <div className="empty-state compact">No payments have been recorded yet.</div>;
  return (
    <>
      <div className={`activity-chart${hasActivity ? "" : " is-empty"}`} aria-label="Money paid and held each month">
        {months.map((month) => {
          const settled = Number(asBigInt(month.settledAmount));
          const committed = Number(asBigInt(month.committedAmount));
          return (
            <div
              className="chart-column"
              key={month.month}
              title={`${month.month}: ${formatMoney(month.settledAmount, decimals, code)} paid · ${formatMoney(month.committedAmount, decimals, code)} held`}
            >
              <span className="chart-value">{settled > 0 ? formatCompact(month.settledAmount, decimals) : ""}</span>
              <div className="chart-bars">
                <span className="chart-bar" style={{ height: `${Math.max(settled > 0 ? 4 : 0, (settled / max) * 100)}%` }} />
                <span className="chart-bar secondary" style={{ height: `${Math.max(committed > 0 ? 4 : 0, (committed / max) * 100)}%` }} />
              </div>
              <span className="chart-label">{month.month.split(" ")[0]}</span>
            </div>
          );
        })}
      </div>
      {!hasActivity && <p className="chart-note">No payments in the last six months yet. They will show here after you send payments.</p>}
      <div className="legend">
        <span><i className="dot" />Paid</span>
        <span><i className="dot violet" />Held</span>
      </div>
    </>
  );
}

function TransactionList({ transactions, decimals, code }: { transactions: ActivityTransaction[]; decimals: number; code: string }) {
  if (transactions.length === 0) {
    return (
      <div className="empty-state">
        <ReceiptText size={24} aria-hidden="true" />
        <strong>No payments yet</strong>
        <p>Send a payment and it will show up here.</p>
        <Link href="/payments" className="btn btn-secondary btn-small"><Plus size={14} />Make a payment</Link>
      </div>
    );
  }
  return (
    <div className="transaction-list">
      {transactions.slice(0, 5).map((transaction) => (
        <div className="transaction-row" key={transaction.id}>
          <div className="transaction-icon"><ArrowUpRight size={16} aria-hidden="true" /></div>
          <div className="transaction-copy">
            <strong>{transaction.purpose}</strong>
            <span>
              {transaction.allocationName || "No budget"} · {transaction.recipientName || "No recipient"} · {formatDate(transaction.occurredAt)}
            </span>
          </div>
          <div className="transaction-amount">
            <strong>{formatMoney(transaction.amount, decimals, code)}</strong>
            <StatusPill status={transaction.status} />
          </div>
        </div>
      ))}
    </div>
  );
}

function PolicyPanel({ allocations, details, asset }: { allocations: Allocation[]; details: AllocationDetails | null; asset: TreasuryOverview["asset"] }) {
  const { code, decimals } = asset;
  const protectedCount = allocations.filter((allocation) => asBigInt(allocation.protectedReserveFloor) > 0n).length;
  return (
    <aside className="panel panel-pad policy-panel">
      <div className="panel-heading">
        <div>
          <div className="eyebrow eyebrow-mint">Spending rules</div>
          <h2>Your safety rules</h2>
          <p>{details ? `${details.allocation.name} · these rules apply` : "Simple rules that check every payment"}</p>
        </div>
        <span className="panel-glyph"><ShieldCheck size={20} aria-hidden="true" /></span>
      </div>
      {details?.policy ? (
        <div className="policy-list">
          <div className="policy-item">
            <Check size={16} aria-hidden="true" />
            <span>One payment can be up to {formatMoney(details.policy.maxSinglePaymentAmount, decimals, code)}.</span>
          </div>
          <div className="policy-item">
            <Check size={16} aria-hidden="true" />
            <span><ApprovalRule allocationId={details.allocation.id} required={details.policy.requiresApproval} asset={asset} /></span>
          </div>
          <div className="policy-item">
            <Check size={16} aria-hidden="true" />
            <span>{asBigInt(details.allocation.protectedReserveFloor) > 0n ? `${formatMoney(details.allocation.protectedReserveFloor, decimals, code)} is kept safe as a backup amount.` : "No backup amount is set for this budget."}</span>
          </div>
        </div>
      ) : (
        <div className="policy-summary">
          <div className="policy-fact">
            <span className="policy-fact-value">{allocations.length}</span>
            <span className="policy-fact-label">active budget{allocations.length === 1 ? "" : "s"}</span>
          </div>
          <div className="policy-fact">
            <span className="policy-fact-value">{protectedCount}</span>
            <span className="policy-fact-label">budget{protectedCount === 1 ? "" : "s"} with a backup amount</span>
          </div>
        </div>
      )}
      <div className="policy-footer">
        <ShieldCheck size={16} aria-hidden="true" />
        <span>Every payment is checked against your rules before it is approved.</span>
      </div>
      <Link href="/payments" className="btn btn-secondary btn-full">
        <Wallet size={15} aria-hidden="true" />Make a payment
      </Link>
    </aside>
  );
}

export function OverviewPage() {
  const { profile } = useWorkspace();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [activity, setActivity] = useState<TreasuryActivity | null>(null);
  const [balance, setBalance] = useState<Directory["contract"]>(null);
  const [selectedDetails, setSelectedDetails] = useState<AllocationDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<Directory>("/api/v1/directory", controller.signal).then((data) => setBalance(data.contract)).catch(() => undefined);
    // Budgets still show when payment history cannot be loaded.
    const history = apiGet<TreasuryActivity>("/api/v1/payment-history", controller.signal)
      .catch(() => null);
    Promise.all([apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal), history])
      .then(([treasury, currentActivity]) => {
        if (controller.signal.aborted) return;
        setOverview(treasury);
        setActivity(currentActivity);
        setError(null);
      })
      .catch((reason: unknown) => {
        if ((reason as { name?: string }).name !== "AbortError") {
          setError(reason instanceof Error ? reason.message : "We could not load your money data");
        }
      });
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    const first = overview?.allocations[0];
    if (!first) return;
    const controller = new AbortController();
    apiGet<AllocationDetails>(`/api/v1/allocations/${first.id}`, controller.signal)
      .then(setSelectedDetails)
      .catch(() => setSelectedDetails(null));
    return () => controller.abort();
  }, [overview]);

  const totals = useMemo(() => {
    const allocations = overview?.allocations || [];
    return {
      capacity: allocations.reduce((sum, item) => sum + asBigInt(item.limitAmount), 0n),
      available: allocations.reduce((sum, item) => sum + allocationAvailable(item), 0n),
      reserved: allocations.reduce((sum, item) => sum + asBigInt(item.reservedAmount), 0n),
      spent: allocations.reduce((sum, item) => sum + asBigInt(item.spentAmount), 0n),
    };
  }, [overview]);

  const displayName = profile.operatorName || "Admin";
  const orgName = profile.organizationName;

  return (
    <AppShell>
      <Header
        eyebrow={orgName ? `Asgard / ${orgName}` : "Asgard / Overview"}
        title={<span className="greeting">Good day, <span>{displayName}</span></span>}
      >
        <AskAsgard asset={overview?.asset ?? null} onResult={() => setRetry((value) => value + 1)} />
      </Header>
      {error ? (
        <ErrorPanel message={error} onRetry={() => setRetry((value) => value + 1)} />
      ) : !overview ? (
        <LoadingPanel />
      ) : (
        <>
          <section className="kpi-grid" aria-label="Money summary">
            <Kpi
              label={balance ? "Total balance" : "Total budget"}
              value={balance ? asBigInt(balance.balance) : totals.capacity}
              code={overview.asset.code}
              decimals={overview.asset.decimals}
              tone="primary"
              meta={balance && asBigInt(balance.unassignedAmount) > 0n ? `${formatMoney(balance.unassignedAmount, overview.asset.decimals, overview.asset.code)} not in a budget yet` : `${overview.allocations.length} active budget${overview.allocations.length === 1 ? "" : "s"} · ${networkLabel(overview.treasury.network)}`}
              icon={<TrendingUp size={18} aria-hidden="true" />}
            />
            <Kpi
              label="Ready to spend"
              value={totals.available}
              code={overview.asset.code}
              decimals={overview.asset.decimals}
              meta="After holds and spending"
              icon={<Wallet size={17} aria-hidden="true" />}
            />
            <Kpi
              label="Held for payments"
              value={totals.reserved}
              code={overview.asset.code}
              decimals={overview.asset.decimals}
              meta="Waiting to be sent"
              icon={<LockKeyhole size={17} aria-hidden="true" />}
            />
            <Kpi
              label="Money spent"
              value={totals.spent}
              code={overview.asset.code}
              decimals={overview.asset.decimals}
              tone="mint"
              meta="Payments already sent"
              icon={<Check size={17} aria-hidden="true" />}
            />
          </section>

          <div className="overview-grid">
            <section className="panel panel-pad">
              <div className="panel-heading">
                <div>
                  <h2>Your budgets</h2>
                  <p>See how much each team has and how much is left.</p>
                </div>
                <Link href="/allocations" className="btn btn-secondary btn-small">View all budgets</Link>
              </div>
              <div className="allocation-list">
                {overview.allocations.length ? (
                  overview.allocations.map((allocation) => (
                    <AllocationCard key={allocation.id} allocation={allocation} code={overview.asset.code} decimals={overview.asset.decimals} />
                  ))
                ) : (
                  <div className="empty-state compact">No budgets have been set up yet.</div>
                )}
              </div>
            </section>
            <PolicyPanel allocations={overview.allocations} details={selectedDetails} asset={overview.asset} />
          </div>

          <div className="overview-lower">
            <section className="panel panel-pad">
              <div className="panel-heading">
                <div>
                  <h2>Spending by month</h2>
                  <p>Money paid and money held each month</p>
                </div>
              </div>
              {activity ? <ActivityChart activity={activity} decimals={overview.asset.decimals} code={overview.asset.code} /> : <div className="empty-state compact">Payment history could not load. Your budgets above are up to date.</div>}
            </section>
            <section className="panel panel-pad">
              <div className="panel-heading">
                <div>
                  <h2>Recent payments</h2>
                  <p>The latest payments from your workspace</p>
                </div>
                <Link href="/history" className="btn btn-secondary btn-small">View history</Link>
              </div>
              {activity ? <TransactionList transactions={activity.transactions} decimals={overview.asset.decimals} code={overview.asset.code} /> : <div className="empty-state compact">Payment history could not load. Your budgets above are up to date.</div>}
            </section>
          </div>
        </>
      )}
    </AppShell>
  );
}
