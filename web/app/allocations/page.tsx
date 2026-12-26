"use client";

import { Check, ExternalLink, FolderKanban, Hourglass, LockKeyhole, Pencil, Plus, Trash2, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AllocationDetails, Directory, TreasuryOverview, allocationAvailable, apiGet, asBigInt, formatMoney, getErrorMessage, shortAddress, stellarExplorerUrl,
} from "../../lib/api";
import { shareUsed } from "../../lib/share";
import { useWorkspace } from "../../lib/workspace";
import { ApprovalRule } from "../approval-rule";
import { ErrorPanel, Header, LoadingPanel, StatusPill } from "../components";
import { AppShell } from "../navigation";
import { BackupAmount } from "./backup";
import { TotalBalance } from "./balance";
import { ContractUpdate } from "./contract-update";
import type { Done } from "./dialog";
import { AddMoneyForm, NewBudgetForm, PayeeForm, RemoveBudgetForm, RemovePayeeForm, unallocated } from "./forms";

type Payee = Directory["payees"][number];
type OpenForm = { kind: "budget" | "add-money" | "remove-budget" } | { kind: "payee"; payee: Payee | null } | { kind: "remove-payee"; payee: Payee };

export default function BudgetsPage() {
  const { role } = useWorkspace();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [details, setDetails] = useState<AllocationDetails | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<OpenForm | null>(null);
  const [done, setDone] = useState<Done | null>(null);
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
        setSelectedId((current) => data.allocations.find((item) => item.id === current)?.id ?? data.allocations.find((item) => item.id === wanted)?.id ?? data.allocations[0]?.id ?? null);
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(getErrorMessage(reason, "Could not load your budgets")); });
    // Budgets still show when the payee list cannot be loaded.
    apiGet<Directory>("/api/v1/directory", controller.signal).then(setDirectory).catch(() => undefined);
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

  const header = <Header eyebrow="Asgard / Budgets" title="Budgets" subtitle="Split your money, see what is left, and choose who can be paid." />;
  if (error) return <AppShell>{header}<ErrorPanel message={error} onRetry={reload} /></AppShell>;
  if (!overview) return <AppShell>{header}<LoadingPanel label="Loading budgets…" /></AppShell>;

  const { asset, allocations } = overview;
  const money = (value: string | bigint) => formatMoney(value, asset.decimals, asset.code);
  const total = allocations.reduce((sum, item) => sum + asBigInt(item.limitAmount), 0n);
  const selected = allocations.find((item) => item.id === selectedId);
  const isManager = role === "admin";
  const canEdit = isManager && directory?.contract?.updateWaiting === false;

  function finish(result: Done) {
    setForm(null);
    setDone(result);
    reload();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <AppShell>
      {header}
      {done && (
        <div className="success-banner" role="status">
          <Check size={17} aria-hidden="true" /><span>{done.message}</span>
          <a className="hash-link" href={stellarExplorerUrl(overview.treasury.network, "tx", done.transactionHash)} target="_blank" rel="noreferrer">
            See it on Stellar <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
      )}
      {isManager && directory?.contract?.updateWaiting && <ContractUpdate onDone={finish} />}

      {directory && (
        <TotalBalance overview={overview} directory={directory} onRefresh={reload} testMoney={isManager} onAdd={canEdit && selected ? () => setForm({ kind: "add-money" }) : undefined} />
      )}

      <div className="allocation-layout">
        <section className="panel panel-pad">
          <div className="panel-heading">
            <div>
              <h2>Your budgets ({allocations.length})</h2>
              <p>{money(total)} given to them so far</p>
            </div>
            {canEdit && (
              <div className="toolbar-actions">
                <button type="button" className="btn btn-primary btn-small" onClick={() => setForm({ kind: "budget" })}>
                  <Plus size={15} aria-hidden="true" />New budget
                </button>
              </div>
            )}
          </div>
          {allocations.length === 0 && (
            <div className="empty-state"><FolderKanban size={24} aria-hidden="true" /><strong>No budgets yet</strong><p>Create one for each project or team, so their money stays separate.</p></div>
          )}
          <div className="budget-cards">
            {allocations.map((item) => {
              const limit = asBigInt(item.limitAmount);
              const [spent, held, backup] = [item.spentAmount, item.reservedAmount, item.protectedReserveFloor].map(asBigInt);
              return (
                <button key={item.id} type="button" className="budget-card" aria-pressed={item.id === selectedId} onClick={() => setSelectedId(item.id)}>
                  <span className="allocation-icon"><FolderKanban size={19} aria-hidden="true" /></span>
                  <span className="budget-name"><strong>{item.name}</strong><small>{item.description || "No description"}</small></span>
                  {limit === 0n
                    ? <span className="budget-left waiting"><Hourglass size={15} aria-hidden="true" />Waiting for money</span>
                    : <span className="budget-left"><strong>{money(allocationAvailable(item))}</strong><small>left of {money(limit)}</small></span>}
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
                  <div className="policy-item"><Check size={17} aria-hidden="true" /><span><ApprovalRule allocationId={details.allocation.id} required={details.policy.requiresApproval} asset={asset} /></span></div>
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
                <h3>Who it can pay</h3>
                <div className="tag-list">
                  {details.recipients.length ? details.recipients.map((item) => <span className="tag" key={item.id}>{item.displayName}</span>) : <span className="responsive-note">Nobody yet.</span>}
                </div>
              </div>
              {canEdit && (
                <div className="budget-remove">
                  {unallocated(directory) > 0n && (
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => setForm({ kind: "add-money" })}>
                      <Plus size={14} aria-hidden="true" />Add money
                    </button>
                  )}
                  <button type="button" className="btn btn-danger btn-small" onClick={() => setForm({ kind: "remove-budget" })}>
                    <Trash2 size={14} aria-hidden="true" />Remove budget
                  </button>
                </div>
              )}
            </>
          ) : !detailsError && <div className="empty-state">Choose a budget to see its rules.</div>}
        </section>
      </div>

      {directory && (
        <section className="panel panel-pad payees" id="payees">
          <div className="panel-heading">
            <div>
              <h2>People you can pay ({directory.payees.length})</h2>
              <p>Asgard refuses payments to anyone who is not on this list.</p>
            </div>
            {canEdit && (
              <button type="button" className="btn btn-primary btn-small" disabled={allocations.length === 0} onClick={() => setForm({ kind: "payee", payee: null })}>
                <UserPlus size={15} aria-hidden="true" />Add payee
              </button>
            )}
          </div>
          {directory.payees.length ? (
            <ul className="payee-list">
              {directory.payees.map((payee) => (
                <li key={payee.id}>
                  <span className="payee-initial" aria-hidden="true">{payee.displayName.charAt(0).toUpperCase()}</span>
                  <span className="payee-name">
                    <strong>{payee.displayName}</strong>
                    <a href={stellarExplorerUrl(overview.treasury.network, "account", payee.stellarAddress)} target="_blank" rel="noreferrer" title={payee.stellarAddress}>
                      {shortAddress(payee.stellarAddress, 6, 6)}
                    </a>
                  </span>
                  <span className="tag-list">
                    {payee.allocationIds.length === 0 && <span className="responsive-note">No budget can pay them</span>}
                    {payee.allocationIds.map((id) => <span className="tag" key={id}>{allocations.find((item) => item.id === id)?.name ?? "Budget"}</span>)}
                  </span>
                  {canEdit && (
                    <span className="payee-actions">
                      <button type="button" className="btn btn-secondary btn-small" onClick={() => setForm({ kind: "payee", payee })} aria-label={`Edit ${payee.displayName}`}>
                        <Pencil size={14} aria-hidden="true" /><span>Edit</span>
                      </button>
                      <button type="button" className="btn btn-danger btn-small" onClick={() => setForm({ kind: "remove-payee", payee })} aria-label={`Remove ${payee.displayName}`}>
                        <Trash2 size={14} aria-hidden="true" /><span>Remove</span>
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : <div className="empty-state"><Users size={24} aria-hidden="true" /><strong>No payees yet</strong><p>{allocations.length ? "Add the first person or company you want to pay." : "Create a budget first, then add who it can pay."}</p></div>}
        </section>
      )}

      {form?.kind === "budget" && directory && <NewBudgetForm overview={overview} directory={directory} onClose={() => setForm(null)} onDone={finish} />}
      {form?.kind === "add-money" && directory && selected && <AddMoneyForm overview={overview} directory={directory} budget={selected} onClose={() => setForm(null)} onDone={finish} />}
      {form?.kind === "remove-budget" && selected && <RemoveBudgetForm overview={overview} budget={selected} onClose={() => setForm(null)} onDone={finish} />}
      {form?.kind === "remove-payee" && <RemovePayeeForm payee={form.payee} onClose={() => setForm(null)} onDone={finish} />}
      {form?.kind === "payee" && directory && <PayeeForm overview={overview} directory={directory} payee={form.payee} onClose={() => setForm(null)} onDone={finish} />}
    </AppShell>
  );
}
