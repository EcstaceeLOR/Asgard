import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { StellarNetwork } from "../domain/types.js";

const stellarPublicKey = z.string().regex(/^G[A-Z2-7]{55}$/, "must be a Stellar public key");
const sorobanContractId = z.string().regex(/^C[A-Z2-7]{55}$/, "must be a Soroban contract ID");
const stellarSecret = z.string().regex(/^S[A-Z2-7]{55}$/, "must be a Stellar secret key");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  RECONCILIATION_INTERVAL_MS: z.coerce.number().int().min(5_000).max(300_000).default(15_000),
  DATABASE_URL: z.string().url().or(z.string().startsWith("postgres://")).or(z.string().startsWith("postgresql://")),
  STELLAR_NETWORK: z.enum(["testnet", "public"]).default("testnet"),
  STELLAR_HORIZON_URL: z.string().url(),
  SOROBAN_RPC_URL: z.string().url(),
  SOROBAN_CONTRACT_ID: sorobanContractId,
  /** SHA-256 of newer contract code already uploaded to Stellar. The manager is then asked to sign the update. */
  SOROBAN_WASM_HASH: z.string().regex(/^[0-9a-f]{64}$/).optional().or(z.literal("")),
  STELLAR_SIGNER_SECRET: stellarSecret.optional().or(z.literal("")),
  /** Public key of the financial manager, the organization's only admin. */
  ASGARD_ADMIN_WALLET: stellarPublicKey.optional().or(z.literal("")),
  ASGARD_SESSION_SECRET: z.string().min(32).optional().or(z.literal("")),
  ASGARD_WEB_ORIGIN: z.string().url().optional().or(z.literal("")),
  /** Optional AI provider with an OpenAI-compatible chat API. All three are needed to turn it on. */
  ASGARD_AI_BASE_URL: z.string().url().optional().or(z.literal("")),
  ASGARD_AI_API_KEY: z.string().optional(),
  ASGARD_AI_MODEL: z.string().optional(),
  TREASURY_ASSET_CODE: z.string().trim().min(1).max(12),
  TREASURY_ASSET_ISSUER: stellarPublicKey,
  TREASURY_ASSET_DECIMALS: z.coerce.number().int().min(0).max(7),
}).superRefine((value, context) => {
  if (value.NODE_ENV === "production" && !value.STELLAR_SIGNER_SECRET) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["STELLAR_SIGNER_SECRET"],
      message: "is required in production",
    });
  }
});

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  reconciliationIntervalMs: number;
  databaseUrl: string;
  stellarNetwork: StellarNetwork;
  stellarHorizonUrl: string;
  sorobanRpcUrl: string;
  sorobanContractId: string;
  sorobanWasmHash: string | null;
  stellarSignerSecret: string | undefined;
  webOrigin: string | undefined;
  adminWallet: string | undefined;
  sessionSecret: string;
  aiProvider: { baseUrl: string; apiKey: string; model: string } | null;
  treasuryAsset: {
    code: string;
    issuer: string;
    decimals: number;
  };
}

/** Falls back to a key derived from the signer, so sessions survive restarts without extra setup. */
function deriveSessionSecret(signerSecret: string | undefined): string {
  return signerSecret
    ? createHash("sha256").update(`asgard-session:${signerSecret}`).digest("hex")
    : randomBytes(32).toString("hex");
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "environment"}: ${issue.message}`);
    throw new Error(`Invalid environment configuration\n${problems.join("\n")}`);
  }

  const { ASGARD_AI_BASE_URL: baseUrl, ASGARD_AI_API_KEY: apiKey, ASGARD_AI_MODEL: model } = parsed.data;
  return {
    aiProvider: baseUrl && apiKey && model ? { baseUrl, apiKey, model } : null,
    nodeEnv: parsed.data.NODE_ENV,
    port: parsed.data.PORT,
    reconciliationIntervalMs: parsed.data.RECONCILIATION_INTERVAL_MS,
    databaseUrl: parsed.data.DATABASE_URL,
    stellarNetwork: parsed.data.STELLAR_NETWORK,
    stellarHorizonUrl: parsed.data.STELLAR_HORIZON_URL,
    sorobanRpcUrl: parsed.data.SOROBAN_RPC_URL,
    sorobanContractId: parsed.data.SOROBAN_CONTRACT_ID,
    sorobanWasmHash: parsed.data.SOROBAN_WASM_HASH || null,
    stellarSignerSecret: parsed.data.STELLAR_SIGNER_SECRET || undefined,
    webOrigin: parsed.data.ASGARD_WEB_ORIGIN || undefined,
    adminWallet: parsed.data.ASGARD_ADMIN_WALLET || undefined,
    sessionSecret: parsed.data.ASGARD_SESSION_SECRET || deriveSessionSecret(parsed.data.STELLAR_SIGNER_SECRET),
    treasuryAsset: {
      code: parsed.data.TREASURY_ASSET_CODE,
      issuer: parsed.data.TREASURY_ASSET_ISSUER,
      decimals: parsed.data.TREASURY_ASSET_DECIMALS,
    },
  };
}
