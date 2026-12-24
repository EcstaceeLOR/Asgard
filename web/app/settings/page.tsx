"use client";

import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Fingerprint,
  KeyRound,
  Loader2,
  LogOut,
  Save,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import {
  TreasuryOverview,
  apiGet,
  getErrorMessage,
  networkLabel,
  shortAddress,
} from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import { AppShell } from "../navigation";
import { Header } from "../components";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SUPPORTED_WALLETS = "Varial (formerly Freighter), xBull, Rabet, and Hana";

export default function SettingsPage() {
  const {
    hydrated,
    profile,
    saveWorkspace,
    wallet,
    connectWallet,
    disconnectWallet,
    actorId,
    saveActorId,
  } = useWorkspace();
  const [organizationName, setOrganizationName] = useState("");
  const [operatorName, setOperatorName] = useState("");
  const [operatorRole, setOperatorRole] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [actorInput, setActorInput] = useState("");
  const [actorMessage, setActorMessage] = useState<string | null>(null);
  const [actorError, setActorError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"wallet" | "actor" | null>(null);
  const [treasury, setTreasury] = useState<TreasuryOverview | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    setOrganizationName(profile.organizationName);
    setOperatorName(profile.operatorName);
    setOperatorRole(profile.operatorRole);
    setActorInput(actorId);
  }, [hydrated, profile.organizationName, profile.operatorName, profile.operatorRole, actorId]);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<TreasuryOverview>("/api/v1/treasury", controller.signal)
      .then(setTreasury)
      .catch(() => setTreasury(null));
    return () => controller.abort();
  }, []);

  async function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingProfile(true);
    setProfileMessage(null);
    setProfileError(null);
    try {
      if (organizationName.trim().length < 2) throw new Error("Workspace name must have at least 2 letters.");
      const result = await saveWorkspace({ organizationName, operatorName, operatorRole });
      setProfileMessage(
        result.synced
          ? "Your changes are saved."
          : "Your changes are saved in this browser. They will be shared with your team when the server is updated.",
      );
    } catch (reason) {
      setProfileError(getErrorMessage(reason, "We could not save your changes."));
    } finally {
      setSavingProfile(false);
    }
  }

  function submitActor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActorMessage(null);
    setActorError(null);
    const normalized = actorInput.trim();
    if (!UUID_PATTERN.test(normalized)) {
      setActorError("That login code does not look right. Ask for the full code and try again.");
      return;
    }
    saveActorId(normalized);
    setActorMessage("Login code saved. You can now approve payments and see your history.");
  }

  function clearActor() {
    saveActorId("");
    setActorInput("");
    setActorError(null);
    setActorMessage("Login code removed from this browser.");
  }

  async function copyText(value: string, kind: "wallet" | "actor") {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      // Clipboard permission is optional.
    }
  }

  const title = "Settings";
  const subtitle = "Change your workspace name, connect your wallet, and manage your account.";

  return (
    <AppShell>
      <Header eyebrow="Asgard / Settings" title={title} subtitle={subtitle} />
      <div className="settings-grid">
        <section className="panel panel-pad">
          <div className="panel-heading">
            <div>
              <h2>Workspace details</h2>
              <p>This name shows on your overview, sidebar, and reports.</p>
            </div>
            <span className="panel-glyph"><Building2 size={20} aria-hidden="true" /></span>
          </div>
          <form onSubmit={submitProfile}>
            <div className="form-grid settings-form-grid">
              <label className="field full">
                <span>Workspace name</span>
                <input
                  className="input"
                  value={organizationName}
                  onChange={(event) => setOrganizationName(event.target.value)}
                  placeholder="For example: Arcadia Labs"
                  maxLength={64}
                  required
                />
              </label>
              <label className="field">
                <span>Your name <em>optional</em></span>
                <input
                  className="input"
                  value={operatorName}
                  onChange={(event) => setOperatorName(event.target.value)}
                  placeholder="Admin"
                  maxLength={48}
                />
              </label>
              <label className="field">
                <span>Your job title <em>optional</em></span>
                <input
                  className="input"
                  value={operatorRole}
                  onChange={(event) => setOperatorRole(event.target.value)}
                  placeholder="Finance manager"
                  maxLength={48}
                />
              </label>
            </div>
            {profileMessage && <div className="success-banner" role="status"><CheckCircle2 size={16} aria-hidden="true" />{profileMessage}</div>}
            {profileError && <div className="inline-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>{profileError}</span></div>}
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={savingProfile || !hydrated}>
                {savingProfile ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
                Save changes
              </button>
              <span className="responsive-note">Your name shows in the greeting. Leave it blank and we will say “Admin”.</span>
            </div>
          </form>

          {treasury && (
            <div className="detail-section">
              <h3>Connected account</h3>
              <div className="mini-facts treasury-facts">
                <div><span>Network</span><strong>{networkLabel(treasury.treasury.network)}</strong></div>
                <div><span>Coin</span><strong>{treasury.asset.code}</strong></div>
                <div><span>Status</span><strong>{treasury.treasury.status}</strong></div>
              </div>
              {treasury.treasury.publicKey && (
                <div className="readonly-row">
                  <span>Account number</span>
                  <code title={treasury.treasury.publicKey}>{shortAddress(treasury.treasury.publicKey, 8, 6)}</code>
                </div>
              )}
              {treasury.treasury.sorobanContractId && (
                <div className="readonly-row">
                  <span>Stellar contract</span>
                  <code title={treasury.treasury.sorobanContractId}>{shortAddress(treasury.treasury.sorobanContractId, 8, 6)}</code>
                </div>
              )}
            </div>
          )}
        </section>

        <div className="settings-stack">
          <section className="panel panel-pad">
            <div className="panel-heading">
              <div>
                <h2>Wallet</h2>
                <p>Connect a Stellar wallet to show who you are in this workspace.</p>
              </div>
              <span className="panel-glyph"><Wallet size={20} aria-hidden="true" /></span>
            </div>
            {wallet ? (
              <div className="wallet-detail-card">
                <div className="wallet-detail-head">
                  <span className="wallet-detail-icon"><Wallet size={19} aria-hidden="true" /></span>
                  <div>
                    <strong>{wallet.walletName}</strong>
                    <small>Connected {new Date(wallet.connectedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</small>
                  </div>
                  <span className="status-pill status-settled"><span className="wallet-dot" aria-hidden="true" />Connected</span>
                </div>
                <div className="wallet-address-box">
                  <code>{wallet.address}</code>
                  <button type="button" className="btn btn-secondary btn-tiny" onClick={() => void copyText(wallet.address, "wallet")}>
                    {copied === "wallet" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                    {copied === "wallet" ? "Copied" : "Copy"}
                  </button>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => void disconnectWallet()}>
                  <LogOut size={15} aria-hidden="true" />Disconnect wallet
                </button>
              </div>
            ) : (
              <div className="empty-state compact wallet-empty">
                <Wallet size={24} aria-hidden="true" />
                <strong>No wallet connected</strong>
                <p>You can use {SUPPORTED_WALLETS}. We only ask for your public address, never your secret key.</p>
                <button type="button" className="btn btn-primary btn-small" onClick={connectWallet} disabled={!hydrated}>
                  <Wallet size={15} aria-hidden="true" />Connect wallet
                </button>
              </div>
            )}
          </section>

          <section className="panel panel-pad">
            <details className="advanced-panel">
              <summary>
                <span className="panel-glyph"><KeyRound size={20} aria-hidden="true" /></span>
                <span>
                  <strong>Advanced: login code</strong>
                  <small>Most people do not need this. Connect your wallet instead.</small>
                </span>
              </summary>
              <div className="advanced-body">
                <div className={`identity-status${actorId ? " is-linked" : " is-missing"}`}>
                  {actorId ? <ShieldCheck size={17} aria-hidden="true" /> : <AlertTriangle size={17} aria-hidden="true" />}
                  <div>
                    <strong>{actorId ? "You are signed in" : "You are not signed in"}</strong>
                    <p>
                      {actorId
                        ? wallet
                          ? "Your wallet is linked to your workspace account."
                          : "This browser is using a saved login code for your workspace account."
                        : "Connect a wallet to sign in, or ask your workspace owner for a login code."}
                    </p>
                  </div>
                </div>
                {actorId && (
                  <div className="readonly-row actor-row">
                    <span>Your login code</span>
                    <code title={actorId}>{actorId}</code>
                    <button type="button" className="icon-button" onClick={() => void copyText(actorId, "actor")} aria-label="Copy login code">
                      {copied === "actor" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                    </button>
                  </div>
                )}
                <form onSubmit={submitActor} className="actor-form">
                  <label className="field">
                    <span>Login code</span>
                    <div className="input-affix">
                      <input
                        className="input"
                        value={actorInput}
                        onChange={(event) => setActorInput(event.target.value)}
                        placeholder="Paste your login code here"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <Fingerprint size={15} aria-hidden="true" />
                    </div>
                  </label>
                  {actorMessage && <div className="success-banner" role="status"><CheckCircle2 size={16} aria-hidden="true" />{actorMessage}</div>}
                  {actorError && <div className="inline-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>{actorError}</span></div>}
                  <div className="form-actions">
                    <button type="submit" className="btn btn-primary btn-small" disabled={!hydrated}>
                      <Save size={14} aria-hidden="true" />Save login code
                    </button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={clearActor} disabled={!actorId && !actorInput}>
                      Remove login code
                    </button>
                  </div>
                </form>
                <p className="settings-hint">
                  A login code lets this browser act for a workspace user. You only need it if you cannot connect a wallet.
                </p>
              </div>
            </details>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
