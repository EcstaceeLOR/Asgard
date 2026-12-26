"use client";

/**
 * Connects Varial (formerly Freighter) through its official SDK, because the extension does not
 * add an API to the page by itself. It is the only wallet offered, since a financial manager must
 * be able to sign budgets and approvals, not just log in.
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

const varialSdk = () => import("@stellar/varial-sdk");
let varialFound = false;

/** Varial can only be detected by asking it, so the answer is cached for detect(). */
function probeVarial(): boolean {
  if (!varialFound) {
    void varialSdk().then((sdk) => sdk.isConnected()).then((result) => { varialFound = Boolean(result.isConnected); }).catch(() => undefined);
  }
  return varialFound;
}

export const walletOptions: WalletOption[] = [
  {
    id: "varial",
    name: "Varial",
    tagline: "Browser extension · formerly Freighter",
    tone: "violet",
    installUrl: "https://www.varialwallet.com",
    detect: () => typeof window !== "undefined" && probeVarial(),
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
  const sdk = await varialSdk();
  if (!(await sdk.isConnected()).isConnected) throw new WalletNotInstalledError("Varial", "https://www.varialwallet.com");
  const address = unwrapAddress(await sdk.requestAccess());
  if (!address) throw new Error("Varial did not return a public key. Unlock the wallet, allow this site, and try again.");
  return address;
}

export async function connectWalletById(id: string): Promise<{ address: string; walletId: string; walletName: string }> {
  if (typeof window === "undefined") throw new Error("Wallet connection is only available in the browser.");
  let address = "";
  try {
    if (id === "varial") address = await connectVarial();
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

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function unwrapSignature(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return toBase64(value);
  if (!value || typeof value !== "object") return "";
  const record = value as UnknownRecord;
  if (record.error) throw record.error;
  return unwrapSignature(record.signedMessage ?? record.signature);
}

/** Asks the wallet to sign the login challenge, which proves the user controls the address. */
export async function signWalletMessage(id: string, address: string, message: string): Promise<string> {
  try {
    if (id !== "varial") throw new Error("Please connect with Varial.");
    const result: unknown = await (await varialSdk()).signMessage(message, { address });
    const signature = unwrapSignature(result);
    if (!signature) throw new Error("The wallet did not sign the login message. Please try again.");
    return signature;
  } catch (reason) {
    throw normalizeWalletError(reason, "The wallet did not sign the login message. Please try again.");
  }
}

/** Asks the wallet to sign a prepared Soroban transaction. Asgard submits it afterwards. */
export async function signWalletTransaction(id: string, address: string, xdr: string, networkPassphrase: string): Promise<string> {
  if (id !== "varial") throw new Error("Please connect with Varial.");
  try {
    const result = await (await varialSdk()).signTransaction(xdr, { networkPassphrase, address });
    if (result.error) throw result.error;
    if (!result.signedTxXdr) throw new Error("The wallet did not sign. Please try again.");
    return result.signedTxXdr;
  } catch (reason) {
    throw normalizeWalletError(reason, "The wallet did not sign. Please try again.");
  }
}

export async function disconnectWalletSession(): Promise<void> {
  try {
    // Asgard keeps no wallet session of its own beyond the login token.
  } catch {
    // Disconnecting the local session is enough if the wallet doesn't support it.
  }
}
