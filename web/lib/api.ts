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

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, cache: "no-store" });
  const payload = await response.json() as ApiEnvelope<T> | { error?: { message?: string } };
  if (!response.ok || !("data" in payload)) {
    throw new Error("error" in payload && payload.error?.message ? payload.error.message : `Request failed (${response.status})`);
  }
  return payload.data;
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
