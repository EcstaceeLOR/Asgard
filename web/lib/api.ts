export interface ApiEnvelope<T> {
  data: T;
  meta: { requestId: string; timestamp: string };
}

export interface Allocation {
  id: string;
  treasuryId: string;
  key: string;
  name: string;
  description: string | null;
  sorobanAllocationId: number | null;
  limitAmount: string;
  protectedReserveFloor: string;
  reservedAmount: string;
  spentAmount: string;
  status: "active" | "paused" | "archived";
}

export interface TreasuryOverview {
  /** Present on newer API builds. The UI may use this as a default workspace label. */
  organizationName?: string;
  treasury: {
    id: string;
    organizationId: string;
    name: string;
    network: "testnet" | "public";
    publicKey: string | null;
    sorobanContractId: string | null;
    status: "active" | "paused";
  };
  asset: {
    id: string;
    treasuryId: string;
    code: string;
    decimals: number;
    issuer: string | null;
    isStablecoin: boolean;
  };
  allocations: Allocation[];
}

export interface AllocationDetails {
  allocation: Allocation;
  policy: {
    version: number;
    maxSinglePaymentAmount: string;
    requiresApproval: boolean;
    enforceReserveFloor: boolean;
  } | null;
  categories: Array<{ key: string; name: string; description: string | null }>;
  recipients: Array<{ id: string; displayName: string; stellarAddress: string; approved: boolean }>;
}

/** Everyone who can be paid, and everything a budget can be built from. */
export interface Directory {
  payees: Array<{ id: string; displayName: string; stellarAddress: string; allocationIds: string[] }>;
  categories: Array<{ key: string; name: string; description: string | null }>;
  /** Null when Stellar could not be reached. */
  contract: {
    /** Everything the contract holds. */
    balance: string;
    /** What no budget has claimed. Below zero when budgets were promised more than there is. */
    unassignedAmount: string;
    updateWaiting: boolean;
  } | null;
}

export interface ActivityTransaction {
  id: string;
  requestKey: string;
  purpose: string;
  status: string;
  amount: string;
  allocationName: string | null;
  recipientName: string | null;
  transactionHash: string | null;
  occurredAt: string;
}

export interface TreasuryActivity {
  transactions: ActivityTransaction[];
  months: Array<{ month: string; settledAmount: string; committedAmount: string }>;
}

export interface ApprovalQueueItem {
  id: string;
  requestKey: string;
  purpose: string;
  amount: string;
  status: string;
  categoryKey: string;
  allocationId: string | null;
  allocationName: string | null;
  recipientName: string;
  assetCode: string;
  assetDecimals: number;
  requestedBy: string;
  createdAt: string;
  expiresAt: string | null;
  policyResult: unknown;
  transactionHash?: string | null;
  approvalDecision?: string | null;
  approvalReason?: string | null;
  decidedAt?: string | null;
}

export interface ReservationRecord {
  id: string;
  paymentRequestId: string;
  requestKey: string;
  purpose: string;
  amount: string;
  status: string;
  paymentStatus: string;
  allocationId: string;
  allocationName: string;
  recipientName: string;
  assetCode: string;
  assetDecimals: number;
  sorobanReservationId: string | null;
  reservedAt: string;
  expiresAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
  transactionHash: string | null;
}

export interface AuditRecord {
  id: string;
  entityType: string;
  entityId: string | null;
  eventType: string;
  source: string;
  actorName: string | null;
  payload: unknown;
  occurredAt: string;
}

export interface AgentStatus {
  reader: "model" | "built_in";
  /** True when approvals must be signed by the financial manager's wallet. */
  walletSigning: boolean;
  limits: Array<{
    allocationId: string;
    scope: "manager" | "members";
    maxPayment: string;
    totalLimit: string;
    spent: string;
    expiresAt: string;
    active: boolean;
    transactionHash: string;
  }>;
}

export type AgentReply =
  | { kind: "question"; question: string; restart: boolean; about?: string }
  | {
    kind: "result";
    payments: Array<{
      paymentRequestId: string;
      recipient: string;
      amount: string;
      category: string;
      budget: string | null;
      outcome: "paid" | "needs_approval" | "refused" | "unconfirmed";
      explanation: string;
      selection: { reason: string; considered: Array<{ allocationId: string; name: string; eligible: boolean; reasons: string[] }> } | null;
      explorerUrl: string | null;
    }>;
    remaining?: { message: string; question: string; about?: string; recipientIds: string[] };
  };

export type ManagerAction =
  | { type: "approve_payment"; paymentRequestId: string }
  | { type: "grant_mandate"; allocationId: string; maxPayment: string; totalLimit: string; expiresAt: string; scope: "manager" | "members" }
  | { type: "revoke_mandate"; allocationId: string }
  | { type: "set_backup_amount"; allocationId: string; amount: string; reason: string }
  | {
    type: "create_budget"; name: string; description: string | null;
    amount: string; maxPayment: string; backupAmount: string; categoryKeys: string[]; recipientIds: string[];
  }
  | { type: "add_money"; allocationId: string; amount: string }
  | { type: "remove_budget"; allocationId: string }
  | { type: "set_payee"; name: string; address: string; allocationIds: string[] }
  | { type: "upgrade_contract" };

export interface ManagerActionResult {
  transactionHash: string;
  settlement: { status: string; transactionHash: string | null; failureMessage: string | null; explorerUrl: string | null } | null;
}

export class AsgardApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AsgardApiError";
    this.status = status;
    this.code = code;
  }
}

/** A visitor's own workspace. */
export interface WorkspaceStatus {
  name: string;
  state: "new" | "setting_up" | "failed" | "ready";
  /** Null for the wallet that manages the demo, which has its own money. */
  testMoney: { amount: string; timesLeft: number; payees: Array<{ name: string; address: string }> } | null;
}

/** Which workspace this browser is looking at. The demo is always seen as a visitor, never signed in. */
export type WorkspaceView = "demo" | "own";

export const VIEW_KEY = "asgard.view.v1";
const SESSION_KEY = "asgard.session.v2";

export function readView(): WorkspaceView {
  return typeof window !== "undefined" && window.localStorage.getItem(VIEW_KEY) === "own" ? "own" : "demo";
}

export interface StoredSession {
  actorId: string;
  role: string;
  token: string;
  expiresAt: string;
}

export function readSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SESSION_KEY) || "null") as Partial<StoredSession> | null;
    if (!parsed || typeof parsed.token !== "string" || typeof parsed.actorId !== "string") return null;
    if (!parsed.expiresAt || new Date(parsed.expiresAt).getTime() <= Date.now()) return null;
    return { actorId: parsed.actorId, role: parsed.role || "requester", token: parsed.token, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export function storeSession(session: StoredSession | null): void {
  if (typeof window === "undefined") return;
  if (session) {
    const { actorId, role, token, expiresAt } = session;
    window.localStorage.setItem(SESSION_KEY, JSON.stringify({ actorId, role, token, expiresAt }));
  } else {
    window.localStorage.removeItem(SESSION_KEY);
  }
}

function messageForResponse(message: string, status: number, code: string): string {
  if (status === 401 && code === "SESSION_EXPIRED") return "Your session has ended. Connect your wallet again.";
  if (status === 204) {
    return "We did not get any data back. Please try again in a moment.";
  }
  if (/unexpected end of json input|json\.parse/i.test(message)) {
    return "We could not read the reply from the server. Please try again.";
  }
  if (!message) return `Something went wrong (${status}). Please try again.`;
  return message;
}

function endSession(): AsgardApiError {
  storeSession(null);
  window.dispatchEvent(new CustomEvent("asgard:session-ended"));
  return new AsgardApiError(401, "SESSION_EXPIRED", "Your session has ended. Connect your wallet again.");
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  const own = readView() === "own" || path.startsWith("/api/v1/workspace");
  if (own && !path.startsWith("/api/v1/session/")) {
    const session = readSession();
    // Without this, an ended session would quietly show the demo's money as the visitor's own.
    if (!session) throw endSession();
    headers.set("authorization", `Bearer ${session.token}`);
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, cache: "no-store" });
  } catch (reason) {
    if ((reason as { name?: string })?.name === "AbortError") throw reason;
    throw new AsgardApiError(0, "NETWORK_ERROR", "We could not connect to the server. Check your internet and try again.");
  }

  let text = "";
  try {
    text = await response.text();
  } catch {
    throw new AsgardApiError(response.status, "READ_ERROR", "The connection was interrupted. Please try again.");
  }

  let payload: (ApiEnvelope<T> & { error?: { code?: string; message?: string } }) | null = null;
  if (text.trim()) {
    try {
      payload = JSON.parse(text) as ApiEnvelope<T> & { error?: { code?: string; message?: string } };
    } catch {
      if (!response.ok) {
        throw new AsgardApiError(response.status, "BAD_RESPONSE", "We could not read the reply from the server. Please try again.");
      }
      throw new AsgardApiError(response.status, "BAD_RESPONSE", "We could not read the reply from the server. Please try again.");
    }
  }

  if (!response.ok || !payload || !("data" in payload)) {
    const rawMessage = payload?.error?.message || "";
    const code = payload?.error?.code || (response.status === 204 ? "EMPTY_RESPONSE" : `HTTP_${response.status}`);
    if (code === "SESSION_EXPIRED") throw endSession();
    const fallback = response.status === 204 || !text.trim()
      ? "We did not get any data back. Please try again in a moment."
      : `Something went wrong (${response.status}). Please try again.`;
    throw new AsgardApiError(
      response.status,
      code,
      messageForResponse(rawMessage, response.status, code) || fallback,
    );
  }

  return payload.data;
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>(path, { signal });
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, { method: "POST", body: JSON.stringify(body) });
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

export function getErrorMessage(reason: unknown, fallback = "Something went wrong"): string {
  if (reason instanceof Error && reason.message) return reason.message;
  if (reason && typeof reason === "object" && "message" in reason) {
    const message = (reason as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  if (typeof reason === "string" && reason.trim()) return reason;
  return fallback;
}

export function asBigInt(value: string | number | bigint): bigint {
  if (typeof value === "bigint") return value;
  try {
    return BigInt(value ?? 0);
  } catch {
    return 0n;
  }
}

export function allocationAvailable(item: Pick<Allocation, "limitAmount" | "reservedAmount" | "spentAmount" | "protectedReserveFloor">): bigint {
  const available = asBigInt(item.limitAmount) - asBigInt(item.reservedAmount) - asBigInt(item.spentAmount) - asBigInt(item.protectedReserveFloor);
  return available > 0n ? available : 0n;
}

export function formatNumber(value: string | number | bigint, decimals: number): string {
  const amount = asBigInt(value);
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = absolute / base;
  const fraction = absolute % base;
  const fractionText = fraction.toString().padStart(decimals, "0").replace(/0+$/, "");
  const formattedWhole = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${formattedWhole}${fractionText ? `.${fractionText}` : ""}`;
}

export function formatMoney(value: string | number | bigint, decimals: number, code: string): string {
  return `${formatNumber(value, decimals)} ${code}`;
}

export function formatMoneyParts(value: string | number | bigint, decimals: number, code: string): { value: string; code: string } {
  return { value: formatNumber(value, decimals), code };
}

export function formatCompact(value: string | number | bigint, decimals: number): string {
  const amount = asBigInt(value);
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const unit = 10n ** BigInt(decimals);
  const whole = Number(absolute / unit);
  if (whole >= 1_000_000) return `${negative ? "-" : ""}${Math.round(whole / 1_000_000)}M`;
  if (whole >= 1_000) return `${negative ? "-" : ""}${Math.round(whole / 1_000)}K`;
  return `${negative ? "-" : ""}${whole}`;
}

export function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function parseMoneyInput(value: string, decimals: number): string {
  const normalized = value.trim();
  if (!/^\d+(\.\d+)?$/.test(normalized)) throw new Error("Amount must be a positive decimal number");
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) throw new Error(`Amount supports up to ${decimals} decimal places`);
  const result = BigInt(whole) * 10n ** BigInt(decimals) + BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (result <= 0n) throw new Error("Amount must be greater than zero");
  return result.toString();
}

/** Like parseMoneyInput, but zero is allowed. */
export function parseMoneyOrZero(value: string, decimals: number): bigint {
  return /^0+(\.0+)?$/.test(value.trim()) ? 0n : BigInt(parseMoneyInput(value, decimals));
}

export function shortAddress(address: string, leading = 6, trailing = 5): string {
  if (address.length <= leading + trailing + 1) return address;
  return `${address.slice(0, leading)}…${address.slice(-trailing)}`;
}

export function shortHash(hash: string): string {
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

export function networkLabel(network?: string): string {
  const normalized = (network || "").toLowerCase();
  if (normalized === "public" || normalized === "mainnet") return "Main network";
  if (normalized === "testnet") return "Test network";
  return humanize(network || "network");
}

export function humanize(value: string): string {
  return value.replaceAll("_", " ").replaceAll("-", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function stellarExplorerUrl(network: "testnet" | "public", kind: "tx" | "account" | "contract", value: string): string {
  const base = network === "public" ? "https://stellar.expert/explorer/public" : "https://stellar.expert/explorer/testnet";
  return `${base}/${kind}/${value}`;
}
