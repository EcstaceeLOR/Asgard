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

export interface WalletSession {
  actorId: string;
  organizationId: string;
  displayName: string;
  role: "requester" | "approver" | "admin";
  walletAddress: string;
}

export interface WalletChallenge {
  challengeId: string;
  walletAddress: string;
  message: string;
  expiresAt: string;
}

export function currentActorId(): string {
  if (typeof window !== "undefined") return window.localStorage.getItem("asgard.actorId") || "";
  return "";
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body != null) headers.set("content-type", "application/json");
  const actor = currentActorId();
  if (actor && (init.method || "GET") !== "GET") headers.set("x-user-id", actor);
  const response = await fetch(path, { ...init, headers, cache: "no-store" });
  const raw = await response.text();
  let payload: ApiEnvelope<T> | { error?: { message?: string } } | null = null;
  if (raw.trim()) {
    try { payload = JSON.parse(raw) as ApiEnvelope<T> | { error?: { message?: string } }; }
    catch { throw new Error(`The API returned an invalid response (${response.status})`); }
  }
  if (!response.ok || !payload || !("data" in payload)) {
    throw new Error(payload && "error" in payload && payload.error?.message ? payload.error.message : `Could not load ${path} (HTTP ${response.status})`);
  }
  return payload.data;
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await apiRequest<T>(path, { signal }); }
    catch (error) {
      if (signal?.aborted || attempt === 2 || !(error instanceof Error) || !/HTTP (204|502|503|504)\)/.test(error.message)) throw error;
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(resolve, 350 * (attempt + 1));
        signal?.addEventListener("abort", () => { window.clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
      });
    }
  }
  throw new Error(`Could not load ${path}`);
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, { method: "POST", body: JSON.stringify(body) });
}

export async function createWalletChallenge(walletAddress: string): Promise<WalletChallenge> {
  return apiPost<WalletChallenge>("/api/v1/session/challenge", { walletAddress });
}

export async function connectWalletSession(walletAddress: string, challengeId: string, signature: string): Promise<WalletSession> {
  return apiPost<WalletSession>("/api/v1/session/connect", { walletAddress, challengeId, signature });
}

export function asBigInt(value: string | number | bigint): bigint {
  return typeof value === "bigint" ? value : BigInt(value);
}

export function formatMoney(value: string | number | bigint, decimals: number, code: string): string {
  const amount = asBigInt(value);
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = absolute / base;
  const fraction = absolute % base;
  const fractionText = fraction.toString().padStart(decimals, "0").replace(/0+$/, "");
  const formattedWhole = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${formattedWhole}${fractionText ? `.${fractionText}` : ""} ${code}`;
}

export function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
}

export function parseMoneyInput(value: string, decimals: number): string {
  const normalized = value.trim();
  if (!/^\d+(\.\d+)?$/.test(normalized)) throw new Error("Amount must be a positive decimal number");
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) throw new Error(`Amount supports up to ${decimals} decimal places`);
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0")).toString();
}
