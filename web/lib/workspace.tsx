"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Loader2,
  LogOut,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  VIEW_KEY,
  apiGet,
  apiPatch,
  apiPost,
  getErrorMessage,
  readSession,
  readView,
  shortAddress,
  storeSession,
  type ManagerAction,
  type ManagerActionResult,
  type StoredSession,
  type WorkspaceStatus,
  type WorkspaceView,
} from "./api";
import {
  WalletNotInstalledError,
  connectWalletById,
  disconnectWalletSession,
  signWalletMessage,
  signWalletTransaction,
  walletOptions,
} from "./wallet-kit";

interface StoredWallet {
  address: string;
  walletId: string;
  walletName: string;
  connectedAt: string;
}

interface WorkspaceProfile {
  organizationName: string;
  operatorName: string;
  operatorRole: string;
}

interface WorkspaceSession extends StoredSession {
  organizationId: string;
  organizationName: string;
  displayName: string;
  ready: boolean;
}

interface WorkspaceContextValue {
  hydrated: boolean;
  /** The demo is always view only, even for someone who also has a workspace. */
  view: WorkspaceView;
  /** Whether this browser can open the visitor's own workspace without connecting again. */
  signedIn: boolean;
  /** Name of the visitor's own workspace, once it exists and they are signed in. */
  ownName: string;
  /** The visitor's own workspace, while they are in it. */
  workspace: WorkspaceStatus | null;
  refreshWorkspace: () => Promise<void>;
  enterDemo: () => void;
  enterOwn: (name: string) => void;
  /** Goes to the visitor's own workspace, or to where they can create it. */
  openOwn: () => void;
  wallet: StoredWallet | null;
  connecting: boolean;
  walletError: string | null;
  clearWalletError: () => void;
  connectWallet: () => void;
  connectWithWallet: (walletId: string) => Promise<void>;
  disconnectWallet: () => Promise<void>;
  walletPickerOpen: boolean;
  closeWalletPicker: () => void;
  profile: WorkspaceProfile;
  saveWorkspace: (input: WorkspaceProfile) => Promise<{ synced: boolean }>;
  /** Empty in the demo. */
  actorId: string;
  /** "admin" is the organization's financial manager. */
  role: string;
  /** Has the financial manager's wallet sign an action, then submits it. */
  signManagerAction: (action: ManagerAction) => Promise<ManagerActionResult>;
  orgModalOpen: boolean;
  openOrgModal: () => void;
  closeOrgModal: () => void;
}

const WALLET_KEY = "asgard.wallet.v1";
const PROFILE_KEY = "asgard.workspace.v1";
const STELLAR_ADDRESS = /^G[A-Z2-7]{55}$/;

const emptyProfile: WorkspaceProfile = {
  organizationName: "",
  operatorName: "",
  operatorRole: "",
};

const visitorProfile: WorkspaceProfile = { organizationName: "Demo workspace", operatorName: "Visitor", operatorRole: "Looking around" };

/** Every page holds data of the open workspace, so changing it starts from a clean page. */
function goTo(view: WorkspaceView, path: string) {
  window.localStorage.setItem(VIEW_KEY, view);
  window.location.assign(path);
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function readWallet(): StoredWallet | null {
  try {
    const raw = window.localStorage.getItem(WALLET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredWallet>;
    if (typeof parsed.address !== "string" || !STELLAR_ADDRESS.test(parsed.address)) return null;
    return {
      address: parsed.address,
      walletId: typeof parsed.walletId === "string" ? parsed.walletId : "",
      walletName: typeof parsed.walletName === "string" && parsed.walletName ? parsed.walletName : "Stellar wallet",
      connectedAt: typeof parsed.connectedAt === "string" ? parsed.connectedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function readProfile(): WorkspaceProfile {
  try {
    const raw = window.localStorage.getItem(PROFILE_KEY);
    if (!raw) return emptyProfile;
    const parsed = JSON.parse(raw) as Partial<WorkspaceProfile>;
    return {
      organizationName: typeof parsed.organizationName === "string" ? parsed.organizationName : "",
      operatorName: typeof parsed.operatorName === "string" ? parsed.operatorName : "",
      operatorRole: typeof parsed.operatorRole === "string" ? parsed.operatorRole : "",
    };
  } catch {
    return emptyProfile;
  }
}

function isDismissError(error: unknown): boolean {
  const message = getErrorMessage(error, "").toLowerCase();
  const code = error && typeof error === "object" && "code" in error ? Number((error as { code?: unknown }).code) : 0;
  return code === -1 || /closed|cancel|denied|rejected by user|user rejected|declined/i.test(message);
}

async function signIn(walletId: string, walletAddress: string, walletName: string): Promise<WorkspaceSession> {
  const challenge = await apiPost<{ challengeId: string; message: string }>("/api/v1/session/challenge", { walletAddress });
  const signature = await signWalletMessage(walletId, walletAddress, challenge.message);
  return apiPost<WorkspaceSession>("/api/v1/session/connect", {
    walletAddress,
    walletName,
    challengeId: challenge.challengeId,
    signature,
  });
}

function announceSession() {
  window.dispatchEvent(new CustomEvent("asgard:actor-updated"));
  window.dispatchEvent(new CustomEvent("asgard:data-changed"));
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  const [wallet, setWallet] = useState<StoredWallet | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [view, setView] = useState<WorkspaceView>("demo");
  const [workspace, setWorkspace] = useState<WorkspaceStatus | null>(null);
  const [profile, setProfile] = useState<WorkspaceProfile>(emptyProfile);
  const [actorId, setActorId] = useState("");
  const [role, setRole] = useState("");
  const [orgModalOpen, setOrgModalOpen] = useState(false);

  useEffect(() => {
    const session = readSession();
    // A wallet without a live session is only a remembered address, so ask to sign in again.
    if (session) {
      setWallet(readWallet());
      setActorId(session.actorId);
      setRole(session.role);
    } else {
      storeSession(null);
      window.localStorage.removeItem(WALLET_KEY);
    }
    setProfile(readProfile());
    setView(readView());
    setHydrated(true);

    function onStorage(event: StorageEvent) {
      if (event.key === WALLET_KEY) setWallet(readWallet());
      if (event.key === PROFILE_KEY) setProfile(readProfile());
      // Another tab changed workspace, and this one must not keep showing the old one's money.
      if (event.key === VIEW_KEY && event.newValue !== event.oldValue && window.location.pathname !== "/") window.location.reload();
    }
    function onSessionEnded() {
      setActorId("");
      setRole("");
      setWallet(null);
      window.localStorage.removeItem(WALLET_KEY);
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener("asgard:session-ended", onSessionEnded);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("asgard:session-ended", onSessionEnded);
    };
  }, []);

  const refreshWorkspace = useCallback(async () => {
    setWorkspace(await apiGet<WorkspaceStatus>("/api/v1/workspace"));
  }, []);

  const inOwn = view === "own" && actorId !== "";
  useEffect(() => {
    if (inOwn) refreshWorkspace().catch(() => undefined);
  }, [inOwn, refreshWorkspace]);

  const enterDemo = useCallback(() => goTo("demo", "/dashboard"), []);
  const enterOwn = useCallback((name: string) => {
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...readProfile(), organizationName: name }));
    goTo("own", "/dashboard");
  }, []);
  const openOwn = useCallback(() => window.location.assign("/enter?own"), []);


  const clearWalletError = useCallback(() => setWalletError(null), []);
  const closeWalletPicker = useCallback(() => {
    setWalletPickerOpen(false);
    setWalletError(null);
  }, []);
  const openOrgModal = useCallback(() => setOrgModalOpen(true), []);
  const closeOrgModal = useCallback(() => setOrgModalOpen(false), []);

  const connectWallet = useCallback(() => {
    setWalletError(null);
    setWalletPickerOpen(true);
  }, []);

  const connectWithWallet = useCallback(async (walletId: string) => {
    setConnecting(true);
    setWalletError(null);
    try {
      const linked = await connectWalletById(walletId);
      const session = await signIn(linked.walletId, linked.address, linked.walletName);
      storeSession(session);
      setActorId(session.actorId);
      setRole(session.role);
      const next: StoredWallet = {
        address: linked.address,
        walletId: linked.walletId,
        walletName: linked.walletName,
        connectedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(WALLET_KEY, JSON.stringify(next));
      setWallet(next);
      setWalletPickerOpen(false);

      announceSession();

      // The name belongs to the wallet's workspace, not to whoever used this browser before.
      const nextProfile = { ...readProfile(), organizationName: session.ready ? session.organizationName : "" };
      window.localStorage.setItem(PROFILE_KEY, JSON.stringify(nextProfile));
      setProfile(nextProfile);
    } catch (error) {
      if (error instanceof WalletNotInstalledError) {
        setWalletError(error.message);
      } else if (!isDismissError(error)) {
        setWalletError(getErrorMessage(error, "We couldn't connect to that wallet. Install or unlock it, then try again."));
      }
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnectWallet = useCallback(async () => {
    setWalletError(null);
    window.localStorage.removeItem(WALLET_KEY);
    setWallet(null);
    await disconnectWalletSession();
    storeSession(null);
    setActorId("");
    setRole("");
    goTo("demo", "/enter");
  }, []);

  const signManagerAction = useCallback(async (action: ManagerAction) => {
    if (!wallet) throw new Error("Connect your wallet first.");
    const prepared = await apiPost<{ actionId: string; transactionXdr: string; networkPassphrase: string }>("/api/v1/wallet-actions", action);
    const signedTransactionXdr = await signWalletTransaction(wallet.walletId, wallet.address, prepared.transactionXdr, prepared.networkPassphrase);
    const result = await apiPost<ManagerActionResult>(`/api/v1/wallet-actions/${prepared.actionId}`, { signedTransactionXdr });
    window.dispatchEvent(new CustomEvent("asgard:data-changed"));
    return result;
  }, [wallet]);

  const saveWorkspace = useCallback(async (input: WorkspaceProfile) => {
    const next: WorkspaceProfile = {
      organizationName: input.organizationName.trim(),
      operatorName: input.operatorName.trim(),
      operatorRole: input.operatorRole.trim(),
    };
    if (next.organizationName.length < 2) throw new Error("Please enter a workspace name with at least 2 letters.");
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
    setProfile(next);
    window.dispatchEvent(new CustomEvent("asgard:workspace-updated", { detail: next }));
    window.dispatchEvent(new CustomEvent("asgard:data-changed"));

    let synced = false;
    if (readSession()) {
      try {
        await apiPatch("/api/v1/organization", { name: next.organizationName });
        synced = true;
      } catch {
        // Only the admin can rename the shared workspace; others keep the name in this browser.
      }
    }
    return { synced };
  }, []);

  const value = useMemo<WorkspaceContextValue>(() => ({
    hydrated,
    view,
    signedIn: actorId !== "",
    ownName: actorId ? profile.organizationName : "",
    workspace,
    refreshWorkspace,
    enterDemo,
    enterOwn,
    openOwn,
    wallet,
    connecting,
    walletError,
    clearWalletError,
    connectWallet,
    connectWithWallet,
    disconnectWallet,
    walletPickerOpen,
    closeWalletPicker,
    profile: view === "demo" ? visitorProfile : profile,
    saveWorkspace,
    actorId: view === "own" ? actorId : "",
    role: view === "own" ? role : "",
    signManagerAction,
    orgModalOpen,
    openOrgModal,
    closeOrgModal,
  }), [
    hydrated,
    view,
    workspace,
    refreshWorkspace,
    enterDemo,
    enterOwn,
    openOwn,
    wallet,
    connecting,
    walletError,
    clearWalletError,
    connectWallet,
    connectWithWallet,
    disconnectWallet,
    walletPickerOpen,
    closeWalletPicker,
    profile,
    saveWorkspace,
    actorId,
    role,
    signManagerAction,
    orgModalOpen,
    openOrgModal,
    closeOrgModal,
  ]);

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
      <WalletPickerModal />
      <WorkspaceModal />
      {walletError && !walletPickerOpen && (
        <div className="app-toast" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div><strong>Wallet connection</strong><p>{walletError}</p></div>
          <button type="button" onClick={clearWalletError} aria-label="Dismiss wallet error"><X size={16} /></button>
        </div>
      )}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return value;
}

function WalletPickerModal() {
  const {
    walletPickerOpen,
    closeWalletPicker,
    connectWithWallet,
    connecting,
    walletError,
    clearWalletError,
  } = useWorkspace();
  const [detected, setDetected] = useState<Record<string, boolean>>({});
  const [installNote, setInstallNote] = useState<string | null>(null);

  useEffect(() => {
    if (!walletPickerOpen) return;
    clearWalletError();
    setInstallNote(null);
    const scan = () => {
      const next: Record<string, boolean> = {};
      for (const option of walletOptions) {
        try { next[option.id] = option.detect(); } catch { next[option.id] = false; }
      }
      setDetected(next);
    };
    scan();
    const interval = window.setInterval(scan, 450);
    const stop = window.setTimeout(() => window.clearInterval(interval), 3000);
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeWalletPicker();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(stop);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [walletPickerOpen, clearWalletError, closeWalletPicker]);

  if (!walletPickerOpen) return null;

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !connecting) closeWalletPicker(); }}>
      <section className="modal-card wallet-picker-modal" role="dialog" aria-modal="true" aria-labelledby="wallet-picker-title">
        <div className="modal-icon"><Wallet size={22} aria-hidden="true" /></div>
        <button type="button" className="modal-close" onClick={closeWalletPicker} disabled={connecting} aria-label="Close wallet picker"><X size={18} /></button>
        <div className="eyebrow">Stellar wallet</div>
        <h2 id="wallet-picker-title">Connect a wallet</h2>
        <p className="modal-description">
          Pick the wallet you use for Stellar. You will be asked to sign a short login message. It costs nothing and cannot move money. Asgard never asks for your secret key.
        </p>
        <div className="wallet-option-list">
          {walletOptions.map((option) => {
            const isDetected = Boolean(detected[option.id]);
            return (
              <button
                key={option.id}
                type="button"
                className="wallet-option"
                onClick={() => {
                  if (!isDetected) {
                    setInstallNote(`Opened the ${option.name} page in a new tab. Install it, then come back here to connect.`);
                    window.open(option.installUrl, "_blank", "noopener,noreferrer");
                    return;
                  }
                  setInstallNote(null);
                  void connectWithWallet(option.id);
                }}
                disabled={connecting}
              >
                <span className={`wallet-option-icon tone-${option.tone}`} aria-hidden="true">{option.name.charAt(0)}</span>
                <span className="wallet-option-copy">
                  <strong>{option.name}</strong>
                  <small>{option.tagline}</small>
                </span>
                {isDetected ? (
                  <span className="wallet-detected"><span className="wallet-dot" aria-hidden="true" />Found</span>
                ) : (
                  <span className="wallet-not-detected">Get it</span>
                )}
                {connecting ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <ChevronRight size={17} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        {installNote && !walletError && (
          <div className="success-banner" role="status">
            <CheckCircle2 size={16} aria-hidden="true" />
            {installNote}
          </div>
        )}
        {walletError && (
          <div className="inline-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{walletError}</span>
          </div>
        )}
        <div className="wallet-picker-footer">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>
            New to Stellar?{" "}
            <a href="https://www.varialwallet.com" target="_blank" rel="noreferrer">Get Varial <ArrowUpRight size={11} aria-hidden="true" /></a>{" "}
            or use xBull, Rabet, or Hana. Then come back here to connect.
          </span>
        </div>
      </section>
    </div>
  );
}

function WorkspaceModal() {
  const { orgModalOpen, closeOrgModal, profile, saveWorkspace } = useWorkspace();
  const [organizationName, setOrganizationName] = useState(profile.organizationName);
  const [operatorName, setOperatorName] = useState(profile.operatorName);
  const [operatorRole, setOperatorRole] = useState(profile.operatorRole);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!orgModalOpen) return;
    setOrganizationName(profile.organizationName);
    setOperatorName(profile.operatorName);
    setOperatorRole(profile.operatorRole);
    setError(null);
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 60);
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeOrgModal();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [orgModalOpen, profile, closeOrgModal]);

  if (!orgModalOpen) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (organizationName.trim().length < 2) {
      setError("Use at least 2 characters for your organization name.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveWorkspace({ organizationName, operatorName, operatorRole });
      closeOrgModal();
    } catch (reason) {
      setError(getErrorMessage(reason, "Workspace could not be saved."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeOrgModal(); }}>
      <section className="modal-card workspace-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-modal-title">
        <div className="modal-icon"><Building2 size={22} aria-hidden="true" /></div>
        <button type="button" className="modal-close" onClick={closeOrgModal} aria-label="Close workspace settings"><X size={18} /></button>
        <div className="eyebrow">{profile.organizationName ? "Workspace details" : "Welcome to Asgard"}</div>
        <h2 id="workspace-modal-title">{profile.organizationName ? "Workspace details" : "Name your workspace"}</h2>
        <p className="modal-description">
          This name shows on your overview and reports. You can change it later in Settings.
        </p>
        <form onSubmit={submit}>
          <label className="field">
            <span>Workspace name</span>
            <input
              ref={inputRef}
              className="input"
              value={organizationName}
              onChange={(event) => setOrganizationName(event.target.value)}
              placeholder="For example: Arcadia Labs"
              maxLength={64}
              autoComplete="organization"
              required
            />
          </label>
          <div className="form-grid modal-form-grid">
            <label className="field">
              <span>Your name <em>optional</em></span>
              <input
                className="input"
                value={operatorName}
                onChange={(event) => setOperatorName(event.target.value)}
                placeholder="Admin"
                maxLength={48}
                autoComplete="name"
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
          {error && <div className="inline-error" role="alert"><AlertTriangle size={15} aria-hidden="true" />{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={closeOrgModal}>Later</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <><Loader2 size={16} className="spin" aria-hidden="true" />Saving…</> : <><Check size={16} aria-hidden="true" />Save</>}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export function WalletControl({ compact = false }: { compact?: boolean }) {
  const { hydrated, view, ownName, wallet, disconnectWallet } = useWorkspace();
  const [copied, setCopied] = useState(false);

  if (!hydrated) {
    return <div className={`wallet-connect wallet-skeleton${compact ? " compact" : ""}`} aria-hidden="true" />;
  }

  if (!wallet || view === "demo") {
    return (
      <Link href="/enter?own" className={`wallet-connect${compact ? " compact" : ""}`}>
        <Wallet size={16} aria-hidden="true" />
        <span>{ownName ? "My workspace" : "Connect wallet"}</span>
      </Link>
    );
  }

  async function copyAddress() {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard permission is optional.
    }
  }

  return (
    <div className={`wallet-cluster${compact ? " compact" : ""}`}>
      <button type="button" className="wallet-chip" onClick={() => void copyAddress()} title={`${wallet.address} · click to copy`}>
        <span className="wallet-dot" aria-hidden="true" />
        <span className="wallet-meta">
          <small>{wallet.walletName}</small>
          <strong>{shortAddress(wallet.address, 6, 5)}</strong>
        </span>
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
      <button type="button" className="wallet-disconnect" onClick={() => void disconnectWallet()} title="Disconnect wallet">
        <LogOut size={14} aria-hidden="true" />
        <span>Disconnect</span>
      </button>
    </div>
  );
}
