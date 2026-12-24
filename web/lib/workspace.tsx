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
  apiPatch,
  currentActorId,
  getErrorMessage,
  setStoredActorId,
  shortAddress,
} from "./api";
import {
  WalletNotInstalledError,
  connectWalletById,
  disconnectWalletSession,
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

interface WorkspaceSession {
  actorId?: string;
  organizationId?: string;
  organizationName?: string;
  displayName?: string;
  role?: string;
}

interface WorkspaceContextValue {
  hydrated: boolean;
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
  actorId: string;
  saveActorId: (value: string) => void;
  orgModalOpen: boolean;
  openOrgModal: () => void;
  closeOrgModal: () => void;
}

const WALLET_KEY = "asgard.wallet.v1";
const PROFILE_KEY = "asgard.workspace.v1";
const ACTOR_SOURCE_KEY = "asgard.actorSource";
const STELLAR_ADDRESS = /^G[A-Z2-7]{55}$/;

const emptyProfile: WorkspaceProfile = {
  organizationName: "",
  operatorName: "",
  operatorRole: "",
};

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

async function linkWalletSession(address: string, walletName: string): Promise<WorkspaceSession | null> {
  try {
    const response = await fetch("/api/v1/workspace/connect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ walletAddress: address, walletName }),
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (!text.trim()) return null;
    const parsed = JSON.parse(text) as { data?: unknown };
    const data = (parsed?.data ?? parsed) as Partial<WorkspaceSession> | null;
    if (!data || typeof data !== "object" || typeof data.actorId !== "string") return null;
    return data as WorkspaceSession;
  } catch {
    return null;
  }
}

function publishActor(nextActorId: string, source: "wallet" | "manual") {
  setStoredActorId(nextActorId);
  if (typeof window !== "undefined") {
    if (nextActorId) window.localStorage.setItem(ACTOR_SOURCE_KEY, source);
    else window.localStorage.removeItem(ACTOR_SOURCE_KEY);
  }
  window.dispatchEvent(new CustomEvent("asgard:actor-updated", { detail: { actorId: nextActorId, source } }));
  window.dispatchEvent(new CustomEvent("asgard:data-changed"));
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  const [wallet, setWallet] = useState<StoredWallet | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [profile, setProfile] = useState<WorkspaceProfile>(emptyProfile);
  const [actorId, setActorId] = useState("");
  const [orgModalOpen, setOrgModalOpen] = useState(false);
  const relinkAttempted = useRef(false);

  useEffect(() => {
    const storedWallet = readWallet();
    setWallet(storedWallet);
    setProfile(readProfile());
    const storedActor = currentActorId();
    setActorId(storedActor);
    setHydrated(true);

    if (storedWallet && !storedActor && !relinkAttempted.current) {
      relinkAttempted.current = true;
      void linkWalletSession(storedWallet.address, storedWallet.walletName).then((session) => {
        if (session?.actorId) {
          publishActor(session.actorId, "wallet");
          setActorId(session.actorId);
        }
      });
    }

    function onStorage(event: StorageEvent) {
      if (event.key === WALLET_KEY) setWallet(readWallet());
      if (event.key === PROFILE_KEY) setProfile(readProfile());
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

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
      const next: StoredWallet = {
        address: linked.address,
        walletId: linked.walletId,
        walletName: linked.walletName,
        connectedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(WALLET_KEY, JSON.stringify(next));
      setWallet(next);
      setWalletPickerOpen(false);

      const session = await linkWalletSession(next.address, next.walletName);
      if (session?.actorId) {
        publishActor(session.actorId, "wallet");
        setActorId(session.actorId);
      } else {
        window.dispatchEvent(new CustomEvent("asgard:wallet-connected", { detail: next }));
        window.dispatchEvent(new CustomEvent("asgard:data-changed"));
      }

      const storedProfile = readProfile();
      let nextProfile = storedProfile;
      const remoteName = session?.organizationName?.trim() || "";
      if (!storedProfile.organizationName && remoteName && !/^novaworks/i.test(remoteName)) {
        nextProfile = { ...storedProfile, organizationName: remoteName };
        window.localStorage.setItem(PROFILE_KEY, JSON.stringify(nextProfile));
        setProfile(nextProfile);
        window.dispatchEvent(new CustomEvent("asgard:workspace-updated", { detail: nextProfile }));
        window.dispatchEvent(new CustomEvent("asgard:data-changed"));
      }
      if (!nextProfile.organizationName) setOrgModalOpen(true);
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
    const source = window.localStorage.getItem(ACTOR_SOURCE_KEY);
    window.localStorage.removeItem(WALLET_KEY);
    setWallet(null);
    await disconnectWalletSession();
    if (source !== "manual") {
      window.localStorage.removeItem("asgard.actorId");
      window.localStorage.removeItem(ACTOR_SOURCE_KEY);
      const fallback = currentActorId();
      setActorId(fallback);
      window.dispatchEvent(new CustomEvent("asgard:actor-updated", { detail: { actorId: fallback, source: "none" } }));
    }
    window.dispatchEvent(new CustomEvent("asgard:wallet-disconnected"));
    window.dispatchEvent(new CustomEvent("asgard:data-changed"));
  }, []);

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
    if (currentActorId()) {
      try {
        await apiPatch("/api/v1/organization", { name: next.organizationName });
        synced = true;
      } catch {
        // Older API deployments keep the workspace name in this browser; Settings shows the scope.
      }
    }
    return { synced };
  }, []);

  const saveActorId = useCallback((value: string) => {
    const normalized = value.trim();
    publishActor(normalized, "manual");
    setActorId(normalized);
  }, []);

  const value = useMemo<WorkspaceContextValue>(() => ({
    hydrated,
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
    saveActorId,
    orgModalOpen,
    openOrgModal,
    closeOrgModal,
  }), [
    hydrated,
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
    saveActorId,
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
          Pick the wallet you use for Stellar. Asgard only reads your public address. It never asks for your secret key.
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
  const { hydrated, wallet, connecting, connectWallet, disconnectWallet } = useWorkspace();
  const [copied, setCopied] = useState(false);

  if (!hydrated) {
    return <div className={`wallet-connect wallet-skeleton${compact ? " compact" : ""}`} aria-hidden="true" />;
  }

  if (!wallet) {
    return (
      <button type="button" className={`wallet-connect${compact ? " compact" : ""}`} onClick={connectWallet} disabled={connecting}>
        {connecting ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Wallet size={16} aria-hidden="true" />}
        <span>{connecting ? "Connecting…" : "Connect wallet"}</span>
      </button>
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
