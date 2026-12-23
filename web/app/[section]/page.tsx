"use client";

import { useEffect, useState } from "react";
import { Download, ShieldCheck } from "lucide-react";
import { AppShell, ConnectWalletPanel, UserChip } from "../navigation";
import { ErrorPanel, Header, LoadingPanel } from "../components";
import { TreasuryActivity, TreasuryOverview, apiGet, formatMoney } from "../../lib/api";
import { useWallet } from "../../lib/wallet";
import { getWorkspaceName, setWorkspaceName } from "../../lib/workspace-name";

export default function OperationalSurface({ params }: { params: { section: string } }) {
  const { address } = useWallet();
  const [overview, setOverview] = useState<TreasuryOverview | null>(null);
  const [activity, setActivity] = useState<TreasuryActivity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workspaceName, setWorkspaceNameInput] = useState("");
  const [nameSaved, setNameSaved] = useState(false);
  const [nameError, setNameError] = useState("");
  useEffect(() => { setWorkspaceNameInput(getWorkspaceName()); }, []);
  function saveWorkspaceName(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try { setWorkspaceName(workspaceName); setNameError(""); setNameSaved(true); }
    catch (reason) { setNameError(reason instanceof Error ? reason.message : "Could not save name"); setNameSaved(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal), apiGet<TreasuryActivity>("/api/v1/activity", controller.signal)])
      .then(([treasury, currentActivity]) => { setOverview(treasury); setActivity(currentActivity); })
      .catch((reason: unknown) => { if ((reason as { name?: string }).name !== "AbortError") setError(reason instanceof Error ? reason.message : "Could not load live workspace state"); });
    return () => controller.abort();
  }, []);
  if (error) return <AppShell><Header title="Workspace" subtitle="Live treasury configuration and reporting." /><ErrorPanel message={error} onRetry={() => window.location.reload()} /></AppShell>;
  if (!overview || !activity) return <AppShell><Header title="Workspace" subtitle="Live treasury configuration and reporting." /><LoadingPanel /></AppShell>;
  if (params.section === "reports") {
    const total = overview.allocations.reduce((sum, item) => sum + BigInt(item.limitAmount), 0n);
    const spent = overview.allocations.reduce((sum, item) => sum + BigInt(item.spentAmount), 0n);
    function exportReport() {
      const rows = [["Allocation", "Budget", "Reserved", "Spent"], ...overview!.allocations.map((item) => [item.name, item.limitAmount, item.reservedAmount, item.spentAmount])];
      const blob = new Blob([rows.map((row) => row.join(",")).join("\n")], { type: "text/csv" }); const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `asgard-treasury-${new Date().toISOString().slice(0, 10)}.csv`; anchor.click(); URL.revokeObjectURL(url);
    }
    return <AppShell><Header title="Treasury reports" subtitle="Export live allocation and settlement data for your finance team." /><section className="report-grid"><div className="panel panel-pad report-hero"><div className="eyebrow">Asgard / Reporting</div><h2>Workspace report</h2><p>Generated from the connected API at the time you export it.</p><button className="button" onClick={exportReport}><Download size={15} />Export allocation CSV</button></div><div className="panel panel-pad"><span className="kpi-label">Configured capacity</span><strong className="report-number">{formatMoney(total, overview.asset.decimals, overview.asset.code)}</strong><span className="kpi-meta">{overview.allocations.length} live allocations</span></div><div className="panel panel-pad"><span className="kpi-label">Recorded spend</span><strong className="report-number">{formatMoney(spent, overview.asset.decimals, overview.asset.code)}</strong><span className="kpi-meta">{activity.transactions.length} recorded transaction{activity.transactions.length === 1 ? "" : "s"}</span></div></section></AppShell>;
  }
  return <AppShell><Header title="Organization" subtitle="Manage your workspace display and wallet identity." /><div className="settings-grid"><section className="panel panel-pad"><div className="panel-heading"><div><div className="eyebrow">Workspace identity</div><h2>{getWorkspaceName() || "Your treasury"}</h2><p>Connected to Stellar {overview.treasury.network}</p></div><ShieldCheck size={22} color="#57e4b2" /></div><form onSubmit={saveWorkspaceName} className="workspace-name-form"><label className="field" htmlFor="workspace-name">Workspace display name<input id="workspace-name" className="input" value={workspaceName} onChange={(event) => { setWorkspaceNameInput(event.target.value); setNameSaved(false); }} placeholder="Enter your organization name" maxLength={80} required /></label><button className="button" type="submit">Save name</button></form><p className="workspace-name-hint">This name appears in this browser. Organization records and settlement details remain unchanged.</p>{nameSaved && <div className="success-banner">Workspace name saved.</div>}{nameError && <div className="inline-error">{nameError}</div>}<div className="settings-row"><span>Wallet session</span>{address ? <strong>{address.slice(0, 7)}…{address.slice(-7)}</strong> : <ConnectWalletPanel title="No wallet connected" description="Connect a wallet to authorize workflow actions." />}</div><div className="settings-row"><span>Network</span><strong>{overview.treasury.network}</strong></div><div className="settings-row"><span>Settlement contract</span><strong className="mono">{overview.treasury.sorobanContractId ? `${overview.treasury.sorobanContractId.slice(0, 8)}…${overview.treasury.sorobanContractId.slice(-8)}` : "Not registered"}</strong></div></section><section className="panel panel-pad"><div className="eyebrow">Treasury asset</div><h2>{overview.asset.code}</h2><p className="subtitle">{overview.asset.isStablecoin ? "Stablecoin asset" : "Configured treasury asset"} · {overview.asset.decimals} decimals</p><div className="settings-row"><span>Issuer</span><strong className="mono">{overview.asset.issuer ? `${overview.asset.issuer.slice(0, 8)}…${overview.asset.issuer.slice(-8)}` : "Native asset"}</strong></div><div className="settings-row"><span>Workspace status</span><span className="status-pill status-settled">{overview.treasury.status}</span></div></section></div></AppShell>;
}
