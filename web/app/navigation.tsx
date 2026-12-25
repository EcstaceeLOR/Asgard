"use client";

import {
  Activity,
  ArrowRight,
  BarChart3,
  Bell,
  Bot,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  Command,
  CornerDownLeft,
  LayoutDashboard,
  Layers3,
  Loader2,
  Menu,
  Search,
  Settings2,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useNavigate } from "./page-transitions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityTransaction,
  Allocation,
  ApprovalQueueItem,
  TreasuryActivity,
  TreasuryOverview,
  apiGet,
  allocationAvailable,
  formatMoney,
  shortAddress,
} from "../lib/api";
import { useWorkspace } from "../lib/workspace";
import { AsgardMark, RidgeArt } from "./brand";

const navItems: Array<{ href: string; label: string; icon: typeof LayoutDashboard }> = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/allocations", label: "Budgets", icon: Layers3 },
  { href: "/agent", label: "Agent", icon: Bot },
  { href: "/payments", label: "Payments", icon: CircleDollarSign },
  { href: "/reservations", label: "Holds", icon: CalendarClock },
  { href: "/approvals", label: "Approvals", icon: CheckCircle2 },
  { href: "/history", label: "History", icon: Activity },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand${compact ? " compact" : ""}`}>
      <AsgardMark size={compact ? 32 : 43} />
      <div className="brand-copy">
        <strong>Asgard</strong>
        <span>Smart fund allocation</span>
      </div>
    </div>
  );
}

function NavLinks({ onNavigate, pendingCount }: { onNavigate?: () => void; pendingCount: number }) {
  const pathname = usePathname();
  return (
    <nav className="nav-list" aria-label="Primary navigation">
      {navItems.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        const isApprovals = href === "/approvals";
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            className={`nav-link${active ? " active" : ""}`}
            aria-current={active ? "page" : undefined}
          >
            <span className="nav-icon"><Icon size={18} strokeWidth={1.9} aria-hidden="true" /></span>
            <span className="nav-label">{label}</span>
            {isApprovals && pendingCount > 0 && <small className="nav-badge">{pendingCount}</small>}
          </Link>
        );
      })}
    </nav>
  );
}

export function SearchButton() {
  return (
    <button
      type="button"
      className="search-trigger"
      onClick={() => window.dispatchEvent(new CustomEvent("asgard:open-search"))}
      aria-label="Search Asgard"
    >
      <Search size={16} aria-hidden="true" />
      <span className="search-placeholder">Search pages, budgets, or payments…</span>
      <kbd><Command size={11} aria-hidden="true" />K</kbd>
    </button>
  );
}

export function NotificationLink() {
  return (
    <Link className="icon-action" href="/history" aria-label="Open history" title="View history">
      <Bell size={18} aria-hidden="true" />
    </Link>
  );
}

/** Kept between pages so the badge does not blink on every page change. */
let lastPendingCount = 0;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { profile, openOrgModal } = useWorkspace();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(lastPendingCount);

  const refreshPending = useCallback(async () => {
    try {
      const approvals = await apiGet<ApprovalQueueItem[]>("/api/v1/approvals");
      setPendingCount(Array.isArray(approvals) ? approvals.filter((item) => item.status === "pending_approval").length : 0);
    } catch {
      setPendingCount(0);
    }
  }, []);

  useEffect(() => { lastPendingCount = pendingCount; }, [pendingCount]);

  useEffect(() => {
    void refreshPending();
    function onRefresh() {
      void refreshPending();
    }
    window.addEventListener("asgard:data-changed", onRefresh);
    window.addEventListener("asgard:actor-updated", onRefresh);
    return () => {
      window.removeEventListener("asgard:data-changed", onRefresh);
      window.removeEventListener("asgard:actor-updated", onRefresh);
    };
  }, [pathname, refreshPending]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    function onOpenSearch() {
      setSearchOpen(true);
    }
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((value) => !value);
      }
    }
    window.addEventListener("asgard:open-search", onOpenSearch);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("asgard:open-search", onOpenSearch);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileOpen || searchOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileOpen, searchOpen]);

  const orgName = profile.organizationName;

  return (
    <div className="shell-grid">
      <aside className={`sidebar${mobileOpen ? " open" : ""}`} aria-label="Asgard navigation">
        <div className="sidebar-glow" aria-hidden="true" />
        <div className="sidebar-top">
          <Link href="/" className="brand-link" aria-label="Go to home page">
            <Brand />
          </Link>
          <NavLinks onNavigate={() => setMobileOpen(false)} pendingCount={pendingCount} />
        </div>
        <div className="sidebar-bottom">
          <RidgeArt />
          <button type="button" className="org-card" onClick={openOrgModal}>
            <span className="org-card-icon"><Building2 size={18} aria-hidden="true" /></span>
            <span className="org-card-copy">
              <strong>{orgName || "Your workspace"}</strong>
              <span>{orgName ? "Tap to edit" : "Tap to name it"}</span>
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </div>
      </aside>

      {mobileOpen && (
        <button type="button" className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />
      )}

      <div className="app-column">
        <div className="mobile-bar">
          <Link href="/" className="brand-link" aria-label="Go to home page">
            <Brand compact />
          </Link>
          <div className="mobile-bar-actions">
            <button type="button" className="icon-action" onClick={() => setSearchOpen(true)} aria-label="Search Asgard">
              <Search size={18} />
            </button>
            <button type="button" className="icon-action" onClick={() => setMobileOpen((value) => !value)} aria-label={mobileOpen ? "Close navigation" : "Open navigation"}>
              {mobileOpen ? <X size={19} /> : <Menu size={19} />}
            </button>
          </div>
        </div>
        <main className="main-content">{children}</main>
      </div>

      <CommandPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}

interface PaletteResult {
  group: string;
  label: string;
  detail: string;
  href: string;
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [treasury, setTreasury] = useState<TreasuryOverview | null>(null);
  const [activity, setActivity] = useState<TreasuryActivity | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal),
      apiGet<TreasuryActivity>("/api/v1/payment-history", controller.signal),
    ])
      .then(([overview, currentActivity]) => {
        setTreasury(overview);
        setActivity(currentActivity);
      })
      .catch(() => {
        // Navigation results remain available when API data can't be loaded.
      })
      .finally(() => setLoading(false));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const results = useMemo<PaletteResult[]>(() => {
    const normalized = query.trim().toLowerCase();
    const base: PaletteResult[] = navItems.map((item) => ({
      group: "Pages",
      label: item.label,
      detail: "Open this page",
      href: item.href,
    }));

    const allocations: PaletteResult[] = (treasury?.allocations || []).map((allocation: Allocation) => ({
      group: "Budgets",
      label: allocation.name,
      detail: `${formatMoney(allocationAvailable(allocation), treasury!.asset.decimals, treasury!.asset.code)} left to spend · ${allocation.description || "Budget"}`,
      href: `/allocations?id=${allocation.id}`,
    }));

    const transactions: PaletteResult[] = (activity?.transactions || []).map((transaction: ActivityTransaction) => ({
      group: "Payments",
      label: transaction.purpose,
      detail: `${transaction.allocationName || "No budget"} · ${transaction.recipientName || "No recipient"}`,
      href: "/history",
    }));

    const combined = [...base, ...allocations, ...transactions];
    if (!normalized) return combined.slice(0, 12);
    return combined
      .filter((item) => `${item.label} ${item.detail} ${item.group}`.toLowerCase().includes(normalized))
      .slice(0, 14);
  }, [query, treasury, activity]);

  function choose(href: string) {
    onClose();
    navigate(href);
  }

  if (!open) return null;

  return (
    <div className="command-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="command-card" role="dialog" aria-modal="true" aria-label="Search Asgard">
        <div className="command-input-row">
          <Search size={19} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && results[0]) {
                event.preventDefault();
                choose(results[0].href);
              }
            }}
            placeholder="Search pages, budgets, or payments…"
            aria-label="Search pages, budgets, or payments"
          />
          {loading && <Loader2 size={16} className="spin" aria-hidden="true" />}
          <button type="button" className="command-close" onClick={onClose} aria-label="Close search"><X size={16} /></button>
        </div>
        <div className="command-results">
          {results.length === 0 ? (
            <div className="command-empty">
              <Search size={22} aria-hidden="true" />
              <strong>No matches found</strong>
              <span>Try a page name, budget name, or recipient.</span>
            </div>
          ) : results.map((item, index) => (
            <button key={`${item.group}-${item.label}-${index}`} type="button" className="command-result" onClick={() => choose(item.href)}>
              <span className="command-result-icon"><ArrowRight size={15} aria-hidden="true" /></span>
              <span className="command-result-copy">
                <strong>{item.label}</strong>
                <small>{item.detail}</small>
              </span>
              <span className="command-result-group">{item.group}</span>
            </button>
          ))}
        </div>
        <div className="command-footer">
          <span><CornerDownLeft size={13} aria-hidden="true" /> open first result</span>
          <span><kbd>Esc</kbd> close</span>
        </div>
      </section>
    </div>
  );
}

export function AddressLabel({ address }: { address: string }) {
  return <code className="address-label">{shortAddress(address, 6, 5)}</code>;
}
