"use client";

import Link from "next/link";
import { Activity, BarChart3, CalendarClock, CheckCircle2, CircleDollarSign, LayoutDashboard, Menu, Settings2, WalletCards, Wallet, X, LogOut } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useWallet } from "../lib/wallet";
import { apiGet, TreasuryOverview } from "../lib/api";
import { useEffect } from "react";
import { getWorkspaceName, WORKSPACE_NAME_EVENT } from "../lib/workspace-name";

const items = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/allocations", label: "Budgets & Allocations", icon: WalletCards },
  { href: "/payments", label: "Payments", icon: CircleDollarSign },
  { href: "/reservations", label: "Reservations", icon: CalendarClock },
  { href: "/approvals", label: "Approvals", icon: CheckCircle2 },
  { href: "/activity", label: "Transactions", icon: Activity },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/settings", label: "Organization", icon: Settings2 },
];

function Brand() {
  return <Link href="/" className="brand" aria-label="Asgard dashboard"><img src="/asgard-wordmark.svg" alt="Asgard Treasury Intelligence" /></Link>;
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return <nav className="nav-list" aria-label="Primary navigation">{items.map(({ href, label, icon: Icon }) => {
    const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
    return <Link key={href} href={href} onClick={onNavigate} className={`nav-link${active ? " active" : ""}`} aria-current={active ? "page" : undefined}><Icon size={17} strokeWidth={1.8} /><span>{label}</span>{label === "Approvals" && <small>Live</small>}</Link>;
  })}</nav>;
}

export function WalletModal({ onClose }: { onClose: () => void }) {
  const { connect } = useWallet();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const providers = [
    { key: "freighter" as const, name: "Freighter", detail: "Browser extension · Stellar native" },
    { key: "xbull" as const, name: "xBull", detail: "Extension and mobile wallet" },
    { key: "lobstr" as const, name: "LOBSTR", detail: "Stellar wallet extension" },
    { key: "albedo" as const, name: "Albedo", detail: "Web wallet signing" },
  ];
  async function handleConnect(key: "freighter" | "xbull" | "lobstr" | "albedo" | "manual", value?: string) {
    setBusy(key); setError(null);
    try { await connect(key, value); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Wallet connection failed"); }
    finally { setBusy(null); }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={onClose}><section className="wallet-modal" role="dialog" aria-modal="true" aria-labelledby="wallet-title" onMouseDown={(event) => event.stopPropagation()}><div className="modal-heading"><div><div className="eyebrow">Asgard / Wallet</div><h2 id="wallet-title">Connect a Stellar wallet</h2><p>Choose a wallet to verify account ownership. It will ask you to sign a short Asgard login message; no funds or transaction permissions are requested.</p></div><button className="icon-button" onClick={onClose} aria-label="Close wallet dialog"><X size={17} /></button></div><div className="wallet-options">{providers.map((item) => <button className="wallet-option" key={item.key} onClick={() => void handleConnect(item.key)} disabled={Boolean(busy)}><span className="wallet-option-icon"><Wallet size={17} /></span><span><strong>{item.name}</strong><small>{item.detail}</small></span><span className="wallet-connect-label">{busy === item.key ? "Verifying…" : "Connect"}</span></button>)}</div>{error && <div className="inline-error">{error}</div>}<p className="wallet-note">Asgard never asks for your secret key. Message signing proves wallet ownership and does not authorize a payment.</p></section></div>;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [workspace, setWorkspace] = useState<TreasuryOverview["treasury"] | null>(null);
  const [displayName, setDisplayName] = useState("");
  useEffect(() => {
    const refresh = () => setDisplayName(getWorkspaceName());
    refresh();
    window.addEventListener(WORKSPACE_NAME_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => { window.removeEventListener(WORKSPACE_NAME_EVENT, refresh); window.removeEventListener("storage", refresh); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal).then((data) => setWorkspace(data.treasury)).catch(() => setWorkspace(null));
    return () => controller.abort();
  }, []);
  const workspaceName = displayName || (workspace?.name && !/novaworks/i.test(workspace.name) ? workspace.name : "Your treasury");
  const networkLabel = workspace ? `Business · Stellar ${workspace.network}` : "Connect to load workspace";
  return <div className="shell-grid"><aside className="sidebar"><Brand /><NavLinks /><Link href="/settings" className="org-switcher" title="Set your workspace name"><div><strong>{workspaceName}</strong><span>{networkLabel}</span></div><span className="org-chevron">⌄</span></Link></aside><main className="main-content"><div className="mobile-nav"><Brand /><button className="button secondary" onClick={() => setOpen((value) => !value)} aria-label={open ? "Close navigation" : "Open navigation"}>{open ? <X size={17} /> : <Menu size={17} />}</button></div>{open && <div className="panel panel-pad mobile-menu"><NavLinks onNavigate={() => setOpen(false)} /></div>}{children}</main></div>;
}

export function UserChip() {
  const { address, disconnect } = useWallet();
  const [showModal, setShowModal] = useState(false);
  const short = address ? `${address.slice(0, 5)}…${address.slice(-5)}` : null;
  return <>{address ? <div className="connected-wallet"><div className="wallet-avatar"><Wallet size={15} /></div><div><strong>{short}</strong><span>Connected wallet</span></div><button className="icon-button" onClick={disconnect} title="Disconnect wallet" aria-label="Disconnect wallet"><LogOut size={14} /></button></div> : <button className="wallet-button" onClick={() => setShowModal(true)}><Wallet size={16} />Connect wallet</button>}{showModal && <WalletModal onClose={() => setShowModal(false)} />}</>;
}

export function ConnectWalletPanel({ title = "Connect your wallet", description = "Connect a Stellar wallet to unlock approvals, reservations, and settlement actions." }: { title?: string; description?: string }) {
  const [showModal, setShowModal] = useState(false);
  return <><div className="wallet-empty"><div className="wallet-empty-icon"><Wallet size={21} /></div><div><h3>{title}</h3><p>{description}</p></div><button className="button" onClick={() => setShowModal(true)}>Connect wallet</button></div>{showModal && <WalletModal onClose={() => setShowModal(false)} />}</>;
}
