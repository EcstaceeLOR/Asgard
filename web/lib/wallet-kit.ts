"use client";

/**
 * Stellar browser-wallet connectors.
 *
 * These talk directly to each wallet's injected provider so the app ships no
 * heavyweight wallet SDK. Varial (formerly Freighter) uses the Freighter API
 * global, while xBull, Rabet, and Hana expose their own injected SDKs.
 */

export interface WalletOption {
  id: string;
  name: string;
  tagline: string;
  tone: "violet" | "amber" | "blue" | "pink";
  installUrl: string;
  detect: () => boolean;
}

export class WalletNotInstalledError extends Error {
  readonly installUrl: string;
  constructor(name: string, installUrl: string) {
    super(`${name} was not detected in this browser. Install or unlock the ${name} extension, then try again.`);
    this.name = "WalletNotInstalledError";
    this.installUrl = installUrl;
  }
}

type UnknownRecord = Record<string, unknown>;

declare global {
  interface Window {
    freighterApi?: {
      requestAccess?: () => Promise<{ address?: string; error?: unknown } | string>;
      getAddress?: () => Promise<{ address?: string; error?: unknown } | string>;
      isConnected?: () => Promise<{ isConnected?: boolean; error?: unknown } | boolean>;
    };
    varialApi?: Window["freighterApi"];
    freighter?: {
      getPublicKey?: () => Promise<string>;
      getAddress?: () => Promise<{ address?: string } | string>;
    };
    xBullSDK?: {
      connect?: (params: { canRequestPublicKey: boolean; canRequestSign: boolean }) => Promise<unknown>;
      getPublicKey?: () => Promise<string>;
    };
    rabet?: {
      connect?: () => Promise<{ publicKey?: string } | string>;
    };
    hanaWallet?: {
      stellar?: {
        getPublicKey?: () => Promise<string>;
      };
    };
  }
}

export const walletOptions: WalletOption[] = [
  {
    id: "varial",
    name: "Varial",
    tagline: "Browser extension · formerly Freighter",
    tone: "violet",
    installUrl: "https://www.varialwallet.com",
    detect: () => Boolean(typeof window !== "undefined" && (window.freighterApi || window.varialApi || window.freighter)),
  },
  {
    id: "xbull",
    name: "xBull",
    tagline: "Extension or web wallet",
    tone: "amber",
    installUrl: "https://xbull.app",
    detect: () => Boolean(typeof window !== "undefined" && window.xBullSDK),
  },
  {
    id: "rabet",
    name: "Rabet",
    tagline: "Browser extension",
    tone: "blue",
    installUrl: "https://rabet.io",
    detect: () => Boolean(typeof window !== "undefined" && window.rabet),
  },
  {
    id: "hana",
    name: "Hana",
    tagline: "Browser extension",
    tone: "pink",
    installUrl: "https://hanawallet.io",
    detect: () => Boolean(typeof window !== "undefined" && window.hanaWallet?.stellar),
  },
];

export function walletDisplayName(productId?: string, productName?: string): string {
  const id = (productId || "").toLowerCase();
  if (id === "app.freighter" || id === "varial" || id === "freighter") return "Varial";
  if (id === "xbull" || id === "xbull_v2") return "xBull";
  if (id === "lobstr") return "LOBSTR";
  if (id === "hana") return "Hana";
  if (id === "albedo") return "Albedo";
  if (id === "rabet") return "Rabet";
  return productName || "Stellar wallet";
}

const STELLAR_ADDRESS = /^G[A-Z2-7]{55}$/;

function unwrapAddress(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  const record = value as UnknownRecord;
  if (record.error) throw record.error;
  for (const key of ["address", "publicKey", "pubkey", "public_key"]) {
    if (typeof record[key] === "string") return record[key] as string;
  }
  return "";
}

function normalizeWalletError(reason: unknown, fallback: string): Error {
  if (reason instanceof Error) return reason;
  if (reason && typeof reason === "object") {
    const record = reason as UnknownRecord;
    const message = typeof record.message === "string" ? record.message : typeof record.error === "string" ? record.error : "";
    if (message) return new Error(message);
  }
  if (typeof reason === "string" && reason.trim()) return new Error(reason);
  return new Error(fallback);
}

async function connectVarial(): Promise<string> {
  const api = window.freighterApi || window.varialApi;
  if (api) {
    if (api.requestAccess) {
      const access = await api.requestAccess();
      const address = unwrapAddress(access);
      if (address) return address;
    }
    if (api.getAddress) {
      const current = await api.getAddress();
      const currentAddress = unwrapAddress(current);
      if (currentAddress) return currentAddress;
    }
    if (api.requestAccess || api.getAddress) {
      throw new Error("Varial did not return a public key. Unlock the wallet, allow this site, and try again.");
    }
  }
  if (window.freighter?.getPublicKey) {
    const address = await window.freighter.getPublicKey();
    if (address) return address;
  }
  if (window.freighter?.getAddress) {
    const current = unwrapAddress(await window.freighter.getAddress());
    if (current) return current;
  }
  throw new WalletNotInstalledError("Varial", "https://www.varialwallet.com");
}

async function connectXBull(): Promise<string> {
  const sdk = window.xBullSDK;
  if (!sdk?.connect || !sdk.getPublicKey) throw new WalletNotInstalledError("xBull", "https://xbull.app");
  await sdk.connect({ canRequestPublicKey: true, canRequestSign: true });
  const address = await sdk.getPublicKey();
  if (!address) throw new Error("xBull did not return a public key. Approve the connection request in xBull and try again.");
  return address;
}

async function connectRabet(): Promise<string> {
  const rabet = window.rabet;
  if (!rabet?.connect) throw new WalletNotInstalledError("Rabet", "https://rabet.io");
  const result = await rabet.connect();
  const address = typeof result === "string" ? result : result?.publicKey || "";
  if (!address) throw new Error("Rabet did not return a public key. Approve the connection in Rabet and try again.");
  return address;
}

async function connectHana(): Promise<string> {
  const stellar = window.hanaWallet?.stellar;
  if (!stellar?.getPublicKey) throw new WalletNotInstalledError("Hana", "https://hanawallet.io");
  const address = await stellar.getPublicKey();
  if (!address) throw new Error("Hana did not return a public key. Unlock Hana and try again.");
  return address;
}

export async function connectWalletById(id: string): Promise<{ address: string; walletId: string; walletName: string }> {
  if (typeof window === "undefined") throw new Error("Wallet connection is only available in the browser.");
  let address = "";
  try {
    if (id === "varial") address = await connectVarial();
    else if (id === "xbull") address = await connectXBull();
    else if (id === "rabet") address = await connectRabet();
    else if (id === "hana") address = await connectHana();
    else throw new Error("Choose a supported Stellar wallet.");
  } catch (reason) {
    throw normalizeWalletError(reason, "We couldn't connect to that wallet. Unlock it and try again.");
  }
  const trimmed = address.trim();
  if (!STELLAR_ADDRESS.test(trimmed)) {
    throw new Error("The wallet returned an invalid Stellar public key. Unlock the wallet and try again.");
  }
  const option = walletOptions.find((item) => item.id === id);
  return {
    address: trimmed,
    walletId: id,
    walletName: walletDisplayName(id, option?.name),
  };
}

export async function disconnectWalletSession(): Promise<void> {
  const api = typeof window !== "undefined" ? window.freighterApi || window.varialApi : undefined;
  try {
    const maybeDisconnect = api as unknown as { disconnect?: () => Promise<void> } | undefined;
    await maybeDisconnect?.disconnect?.();
  } catch {
    // Disconnecting the local session is enough if the wallet doesn't support it.
  }
}
