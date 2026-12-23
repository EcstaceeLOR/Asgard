"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { connectWalletSession, createWalletChallenge, WalletSession } from "./api";

type ProviderName = "freighter" | "xbull" | "lobstr" | "albedo" | "manual";
type WalletContextValue = {
  address: string | null;
  provider: ProviderName | null;
  session: WalletSession | null;
  ready: boolean;
  connect: (provider: ProviderName, manualAddress?: string) => Promise<void>;
  disconnect: () => void;
};

declare global {
  interface Window {
    freighterApi?: Record<string, (...args: unknown[]) => Promise<unknown>>;
    xBullSDK?: Record<string, (...args: unknown[]) => Promise<unknown>>;
    lobstr?: Record<string, (...args: unknown[]) => Promise<unknown>>;
    albedo?: Record<string, (...args: unknown[]) => Promise<unknown>>;
  }
}

const WalletContext = createContext<WalletContextValue | null>(null);
const ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;

function extractAddress(value: unknown): string | null {
  if (typeof value === "string" && ADDRESS_PATTERN.test(value)) return value;
  if (!value || typeof value !== "object") return null;
  for (const key of ["address", "publicKey", "pubkey", "accountId"]) {
    const candidate = (value as Record<string, unknown>)[key];
    if (typeof candidate === "string" && ADDRESS_PATTERN.test(candidate)) return candidate;
  }
  return null;
}

async function fromExtension(provider: ProviderName): Promise<string | null> {
  const api = provider === "freighter" ? window.freighterApi : provider === "xbull" ? window.xBullSDK : provider === "lobstr" ? window.lobstr : window.albedo;
  if (!api) return null;
  const methods = provider === "albedo" ? ["publicKey", "getPublicKey"] : ["requestAccess", "getAddress", "getPublicKey", "connect"];
  for (const method of methods) {
    if (typeof api[method] !== "function") continue;
    try {
      const result = await api[method]();
      const address = extractAddress(result);
      if (address) return address;
    } catch {
      // Try the next compatible method exposed by the wallet.
    }
  }
  return null;
}

function extractSignature(value: unknown): string | null {
  if (typeof value === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) return value;
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of ["signature", "signedMessage"]) {
    const candidate = record[key];
    if (typeof candidate === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(candidate)) return candidate;
    if (candidate instanceof Uint8Array) return btoa(String.fromCharCode(...candidate));
  }
  return null;
}

async function signChallenge(provider: ProviderName, message: string): Promise<string> {
  if (provider === "manual") throw new Error("A wallet that can sign Stellar messages is required to connect.");
  const api = provider === "freighter" ? window.freighterApi : provider === "xbull" ? window.xBullSDK : provider === "lobstr" ? window.lobstr : window.albedo;
  if (!api) throw new Error("The selected wallet is no longer available. Reconnect it and try again.");
  const methods = provider === "freighter" ? ["signMessage", "requestSignMessage"] : ["signMessage", "requestSignMessage"];
  for (const method of methods) {
    const sign = api[method];
    if (typeof sign !== "function") continue;
    try {
      const result = await sign({ message });
      const signature = extractSignature(result);
      if (signature) return signature;
    } catch (error) {
      if (error instanceof Error && /reject|cancel|declin/i.test(error.message)) throw new Error("Wallet signature was declined.");
    }
  }
  throw new Error("This wallet does not expose Stellar SEP-53 message signing in this browser.");
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [provider, setProvider] = useState<ProviderName | null>(null);
  const [session, setSession] = useState<WalletSession | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const savedAddress = window.localStorage.getItem("asgard.walletAddress");
    const savedProvider = window.localStorage.getItem("asgard.walletProvider") as ProviderName | null;
    const savedSession = window.localStorage.getItem("asgard.walletSession");
    if (savedAddress && ADDRESS_PATTERN.test(savedAddress)) setAddress(savedAddress);
    if (savedProvider) setProvider(savedProvider);
    if (savedSession) {
      try { setSession(JSON.parse(savedSession) as WalletSession); } catch { window.localStorage.removeItem("asgard.walletSession"); }
    }
    setReady(true);
  }, []);

  const connect = useCallback(async (selectedProvider: ProviderName, manualAddress?: string) => {
    const walletAddress = selectedProvider === "manual" ? manualAddress || "" : await fromExtension(selectedProvider);
    if (!walletAddress || !ADDRESS_PATTERN.test(walletAddress)) {
      throw new Error(selectedProvider === "manual" ? "Enter a valid Stellar public address." : "That wallet is not available in this browser. Install or unlock it, then try again.");
    }
    const challenge = await createWalletChallenge(walletAddress);
    const signature = await signChallenge(selectedProvider, challenge.message);
    const connectedSession = await connectWalletSession(walletAddress, challenge.challengeId, signature);
    setAddress(walletAddress);
    setProvider(selectedProvider);
    setSession(connectedSession);
    window.localStorage.setItem("asgard.walletAddress", walletAddress);
    window.localStorage.setItem("asgard.walletProvider", selectedProvider);
    window.localStorage.setItem("asgard.actorId", connectedSession.actorId);
    window.localStorage.setItem("asgard.walletSession", JSON.stringify(connectedSession));
  }, []);

  const disconnect = useCallback(() => {
    setAddress(null); setProvider(null); setSession(null);
    ["asgard.walletAddress", "asgard.walletProvider", "asgard.actorId", "asgard.walletSession"].forEach((key) => window.localStorage.removeItem(key));
  }, []);

  const value = useMemo(() => ({ address, provider, session, ready, connect, disconnect }), [address, provider, session, ready, connect, disconnect]);
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const context = useContext(WalletContext);
  if (!context) throw new Error("useWallet must be used inside WalletProvider");
  return context;
}
