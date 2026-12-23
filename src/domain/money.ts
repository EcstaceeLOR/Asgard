import type { Money } from "./types.js";

export const MAX_ASSET_DECIMALS = 7;

export function assertValidAmount(amount: bigint): bigint {
  if (amount < 0n) {
    throw new Error("Money amounts cannot be negative");
  }
  return amount;
}

export function parseDecimalAmount(value: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_ASSET_DECIMALS) {
    throw new Error(`Unsupported asset decimals: ${decimals}`);
  }

  const normalized = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) {
    throw new Error(`Invalid monetary amount: ${value}`);
  }

  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) {
    throw new Error(`Amount has more than ${decimals} decimal places`);
  }

  const paddedFraction = fraction.padEnd(decimals, "0");
  return assertValidAmount(BigInt(`${whole}${paddedFraction}` || "0"));
}

export function formatDecimalAmount(amount: bigint, decimals: number): string {
  assertValidAmount(amount);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_ASSET_DECIMALS) {
    throw new Error(`Unsupported asset decimals: ${decimals}`);
  }
  if (decimals === 0) return amount.toString();

  const raw = amount.toString().padStart(decimals + 1, "0");
  const whole = raw.slice(0, -decimals);
  const fraction = raw.slice(-decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function makeMoney(
  value: string | bigint,
  assetCode: string,
  assetIssuer: string | null,
  decimals: number,
): Money {
  const amount = typeof value === "bigint" ? assertValidAmount(value) : parseDecimalAmount(value, decimals);
  return { amount, assetCode, assetIssuer, decimals };
}
