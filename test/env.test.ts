import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config/env.js";

const validEnvironment = {
  NODE_ENV: "test",
  PORT: "3000",
  DATABASE_URL: "postgres://asgard:asgard@localhost:5432/asgard",
  STELLAR_NETWORK: "testnet",
  STELLAR_HORIZON_URL: "https://horizon-testnet.stellar.org",
  SOROBAN_RPC_URL: "https://soroban-testnet.stellar.org",
  SOROBAN_CONTRACT_ID: `C${"X".repeat(55)}`,
  TREASURY_ASSET_CODE: "USDC",
  TREASURY_ASSET_ISSUER: `G${"A".repeat(55)}`,
  TREASURY_ASSET_DECIMALS: "7",
};

test("environment validation returns typed application configuration", () => {
  const config = loadConfig(validEnvironment);
  assert.equal(config.stellarNetwork, "testnet");
  assert.equal(config.treasuryAsset.decimals, 7);
  assert.equal(config.sorobanContractId.length, 56);
});

test("environment validation fails fast when a required value is missing", () => {
  const missingContract = { ...validEnvironment, SOROBAN_CONTRACT_ID: "" };
  assert.throws(() => loadConfig(missingContract), /SOROBAN_CONTRACT_ID/);
});
