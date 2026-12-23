"use client";

import Link from "next/link";
import { Activity, BarChart3, CalendarClock, CheckCircle2, CircleDollarSign, LayoutDashboard, Menu, Settings2, WalletCards, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";

const items: Array<{ href: string; label: string; icon: typeof LayoutDashboard; badge?: string }> = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/allocations", label: "Allocations", icon: WalletCards },
  { href: "/payments", label: "Payments", icon: CircleDollarSign },
  { href: "/reservations", label: "Reservations", icon: CalendarClock },
  { href: "/approvals", label: "Approvals", icon: CheckCircle2 },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

function Brand() {
  return (
    <div className="brand">
      <div className="brand-mark" aria-hidden="true">A</div>
      <div><strong>Asgard</strong><span>Treasury intelligence</span></div>
    </div>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav className="nav-list" aria-label="Primary navigation">
      {items.map(({ href, label, icon: Icon, badge }) => {
        const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
        return (
          <Link key={href} href={href} onClick={onNavigate} className={`nav-link${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
            <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
            <span>{label}</span>
            {badge && <small>{badge}</small>}
          </Link>
        );
      })}
    </nav>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shell-grid">
      <aside className="sidebar">
        <Brand />
        <NavLinks />
        <div className="org-switcher">
          <strong>Connected treasury</strong>
          <span>Live API state · Stellar Testnet</span>
        </div>
      </aside>
      <main className="main-content">
        <div className="mobile-nav">
          <Brand />
          <button className="button secondary" onClick={() => setOpen((value) => !value)} aria-label={open ? "Close navigation" : "Open navigation"}>
            {open ? <X size={17} /> : <Menu size={17} />}
          </button>
        </div>
        {open && <div className="panel panel-pad" style={{ marginBottom: 18 }}><NavLinks onNavigate={() => setOpen(false)} /></div>}
        {children}
      </main>
    </div>
  );
}

export function UserChip() {
  return <div className="user-chip"><div className="avatar">TN</div><div><strong>Finance workspace</strong><span>Read-only overview</span></div></div>;
}
