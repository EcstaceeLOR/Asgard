"use client";

import { Building2, Check, ChevronDown, Eye, LogOut, Pencil } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../lib/workspace";

/** Shows which workspace is open and moves between the demo and the visitor's own. */
export function WorkspaceMenu() {
  const { hydrated, view, profile, ownName, openOwn, enterDemo, openOrgModal, disconnectWallet } = useWorkspace();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function close(event: MouseEvent | KeyboardEvent) {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const demo = view === "demo";
  return (
    <div className="workspace-menu" ref={box}>
      {open && (
        <div className="workspace-options" id="workspace-options">
          <p>Switch workspace</p>
          <button type="button" aria-current={demo || undefined} onClick={demo ? () => setOpen(false) : enterDemo}>
            <Eye size={17} aria-hidden="true" /><span><strong>Demo workspace</strong><small>View only</small></span>{demo && <Check size={16} aria-label="Open now" />}
          </button>
          <button type="button" aria-current={!demo || undefined} onClick={demo ? openOwn : () => setOpen(false)}>
            <Building2 size={17} aria-hidden="true" /><span><strong>{ownName || "Your own workspace"}</strong><small>{ownName ? "Full access" : "Create it with your wallet"}</small></span>{!demo && <Check size={16} aria-label="Open now" />}
          </button>
          {!demo && (
            <div>
              <button type="button" onClick={() => { setOpen(false); openOrgModal(); }}><Pencil size={15} aria-hidden="true" />Edit details</button>
              <button type="button" onClick={() => void disconnectWallet()}><LogOut size={15} aria-hidden="true" />Disconnect</button>
            </div>
          )}
        </div>
      )}
      <button type="button" className="org-card" aria-expanded={open} aria-controls="workspace-options" onClick={() => setOpen((value) => !value)} disabled={!hydrated}>
        <span className="org-card-icon">{demo ? <Eye size={18} aria-hidden="true" /> : <Building2 size={18} aria-hidden="true" />}</span>
        <span className="org-card-copy">
          <strong>{demo ? "Demo workspace" : profile.organizationName || "Your workspace"}</strong>
          <span>Switch workspace</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/** On every demo page, so nobody wonders why the buttons are missing. */
export function DemoNotice() {
  const { view, ownName } = useWorkspace();
  if (view !== "demo") return null;
  return (
    <aside className="demo-notice">
      <Eye size={17} aria-hidden="true" />
      <p><strong>Demo workspace, view only.</strong> Look at anything you like. To create budgets and make payments, use your own workspace.</p>
      <Link href="/enter?own" className="btn btn-primary btn-small">{ownName ? `Open ${ownName}` : "Open your own workspace"}</Link>
    </aside>
  );
}
