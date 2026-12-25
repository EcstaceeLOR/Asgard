"use client";

import { Check, FolderKanban, LockKeyhole, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AllocationDetails, TreasuryOverview, allocationAvailable, apiGet, asBigInt, formatMoney, getErrorMessage, shortAddress, stellarExplorerUrl,
} from "../../lib/api";
import { shareUsed } from "../../lib/share";
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";
import { AppShell } from "../navigation";
import { BackupAmount } from "./backup";

export default function BudgetsPage() {
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [details, setDetails] = useState<AllocationDetails | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const reload = () => setRetry((value) => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal)
      .then((data) => {
        setOverview(data);
        const wanted = new URLSearchParams(window.location.search).get("id");
        setSelectedId((current) => current ?? data.allocations.find((item) => item.id === wanted)?.id ?? data.allocations[0]?.id ?? null);
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(getErrorMessage(reason, "Could not load your budgets")); });
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setDetailsError(null);
    apiGet<AllocationDetails>(`/api/v1/allocations/${selectedId}`, controller.signal)
      .then(setDetails)
      .catch((reason: unknown) => { if (!controller.signal.aborted) setDetailsError(getErrorMessage(reason, "Could not load this budget")); });
    return () => controller.abort();
  }, [selectedId, retry]);

  const header = <Header eyebrow="Asgard / Budgets" title="Budgets" subtitle="See your budgets, how much is left, and who can be paid." />;
  if (error) return <AppShell>{header}<ErrorPanel message={error} onRetry={reload} /></AppShell>;
  if (!overview) return <AppShell>{header}<LoadingPanel label="Loading budgets…" /></AppShell>;

  const { asset, allocations } = overview;
  const money = (value: string | bigint) => formatMoney(value, asset.decimals, asset.code);
  const total = allocations.reduce((sum, item) => sum + asBigInt(item.limitAmount), 0n);
  const selected = allocations.find((item) => item.id === selectedId);

  return (
    <AppShell>
      {header}
      <div className="allocation-layout">
        <section className="panel panel-pad">
          <div className="panel-heading">
            <div>
              <h2>Your budgets ({allocations.length})</h2>
              <p>{money(total)} in total</p>
            </div>
            <Link href="/payments" className="btn btn-secondary btn-small"><Plus size={15} aria-hidden="true" />Make a payment</Link>
          </div>
          <div className="budget-cards">
            {allocations.map((item) => {
              const limit = asBigInt(item.limitAmount);
              const [spent, held, backup] = [item.spentAmount, item.reservedAmount, item.protectedReserveFloor].map(asBigInt);
              return (
                <button key={item.id} type="button" className="budget-card" aria-pressed={item.id === selectedId} onClick={() => setSelectedId(item.id)}>
                  <span className="allocation-icon"><FolderKanban size={19} aria-hidden="true" /></span>
                  <span className="budget-name"><strong>{item.name}</strong><small>{item.description || "No description"}</small></span>
                  <span className="budget-left"><strong>{money(allocationAvailable(item))}</strong><small>left of {money(limit)}</small></span>
                  <span className="budget-bar" aria-hidden="true">
                    <i className="spent" style={{ width: shareUsed(spent, limit).width }} />
                    <i className="held" style={{ width: shareUsed(held, limit).width }} />
                    <i className="backup" style={{ width: shareUsed(backup, limit).width }} />
                  </span>
                  <span className="budget-key">
                    <span className="spent">{money(spent)} spent</span>
                    <span className="held">{money(held)} held</span>
                    <span className="backup">{money(backup)} backup</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="panel panel-pad">
          {detailsError && <div className="inline-error" role="alert">{detailsError}</div>}
          {details && selected ? (
            <>
              <div className="panel-heading">
                <div>
                  <h2>{details.allocation.name}</h2>
                  <p>{details.allocation.description || "No description"}</p>
                </div>
                <StatusPill status={details.allocation.status} />
              </div>
              <h3>Spending rules</h3>
              {details.policy ? (
                <div className="policy-list">
                  <div className="policy-item"><Check size={17} aria-hidden="true" /><span>One payment can be up to {money(details.policy.maxSinglePaymentAmount)}</span></div>
                  <div className="policy-item"><Check size={17} aria-hidden="true" /><span>{details.policy.requiresApproval ? "The financial manager must approve" : "No approval needed"}</span></div>
                  <div className="policy-item"><LockKeyhole size={17} aria-hidden="true" /><span>{asBigInt(details.allocation.protectedReserveFloor) > 0n ? `${money(details.allocation.protectedReserveFloor)} is locked as a backup amount` : "No backup amount is locked"}</span></div>
                </div>
              ) : <div className="empty-state compact">No spending rules are set for this budget.</div>}
              <BackupAmount key={details.allocation.id} allocation={details.allocation} asset={asset} onChanged={reload} />
              <div className="detail-section">
                <h3>Types of spending</h3>
                <div className="tag-list">
                  {details.categories.length ? details.categories.map((item) => <span className="tag" key={item.key}>{item.name}</span>) : <span className="responsive-note">None yet.</span>}
                </div>
              </div>
              <div className="detail-section">
                <h3>People you can pay ({details.recipients.length})</h3>
                <ul className="payee-list">
                  {details.recipients.map((item) => (
                    <li key={item.id}>
                      <span className="payee-initial" aria-hidden="true">{item.displayName.charAt(0).toUpperCase()}</span>
                      <span className="payee-name">
                        <strong>{item.displayName}</strong>
                        <a href={stellarExplorerUrl(overview.treasury.network, "account", item.stellarAddress)} target="_blank" rel="noreferrer" title={item.stellarAddress}>
                          {shortAddress(item.stellarAddress, 6, 6)}
                        </a>
                      </span>
                      <StatusPill status={item.approved ? "Approved" : "Not approved"} />
                    </li>
                  ))}
                </ul>
                {details.recipients.length === 0 && <div className="empty-state compact">No people added yet.</div>}
              </div>
            </>
          ) : !detailsError && <div className="empty-state">Choose a budget to see its rules.</div>}
        </section>
      </div>

    </AppShell>
  );
}
