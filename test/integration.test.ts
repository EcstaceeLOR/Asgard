import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { loadConfig } from "../src/config/env.js";
import { createApiServer } from "../src/api/server.js";
import { createDbPool } from "../src/db/client.js";
import { TreasuryRepository } from "../src/db/repositories/treasury.js";
import { PaymentRequestService } from "../src/services/payment-requests.js";
import { SettlementService } from "../src/services/settlement.js";
import { WorkflowService } from "../src/services/workflows.js";
import { createSorobanAdapter } from "../src/stellar/soroban.js";
import { createReconciliationWorker } from "../src/services/reconciliation.js";
import type { Pool } from "pg";

const enabled = process.env.ASGARD_INTEGRATION === "1";

const ids = {
  organization: "00000000-0000-4000-8000-000000000001",
  treasury: "00000000-0000-4000-8000-000000000002",
  asset: "00000000-0000-4000-8000-000000000003",
  alpha: "00000000-0000-4000-8000-000000000010",
  beta: "00000000-0000-4000-8000-000000000011",
  payroll: "00000000-0000-4000-8000-000000000012",
  requester: "00000000-0000-4000-8000-000000000030",
  approver: "00000000-0000-4000-8000-000000000031",
  admin: "00000000-0000-4000-8000-000000000032",
  devRecipient: "00000000-0000-4000-8000-000000000040",
};

interface ApiSuccess<T> { data: T; meta: { requestId: string; timestamp: string } }
interface ApiFailure { error: { code: string; message: string }; meta: { requestId: string; timestamp: string } }

let pool: Pool | undefined;
let server: Server | undefined;
let baseUrl = "";
const createdPaymentIds: string[] = [];

function amount(whole: number): string {
  return String(whole * 10_000_000);
}

async function api<T>(path: string, options: { actor?: string; method?: string; body?: unknown } = {}): Promise<{ status: number; body: ApiSuccess<T> | ApiFailure }> {
  const init: RequestInit = {
    method: options.method ?? "GET",
    headers: {
      ...(options.actor ? { "x-user-id": options.actor } : {}),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
  };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  const response = await fetch(`${baseUrl}${path}`, init);
  return { status: response.status, body: await response.json() as ApiSuccess<T> | ApiFailure };
}

function success<T>(result: { status: number; body: ApiSuccess<T> | ApiFailure }): T {
  assert.ok("data" in result.body, `expected success response: ${JSON.stringify(result.body)}`);
  return result.body.data;
}

function failure(result: { status: number; body: ApiSuccess<unknown> | ApiFailure }, expectedStatus: number, expectedCode: string): void {
  assert.equal(result.status, expectedStatus, JSON.stringify(result.body));
  assert.ok("error" in result.body);
  assert.equal(result.body.error.code, expectedCode);
}

function requestBody(requestKey: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    requestKey,
    idempotencyKey: `${requestKey}-idempotency`,
    treasuryId: ids.treasury,
    allocationId: ids.alpha,
    recipientId: ids.devRecipient,
    assetId: ids.asset,
    amount: amount(100),
    purpose: `Integration verification ${requestKey}`,
    categoryKey: "development",
    ...overrides,
  };
}

async function startApi(): Promise<void> {
  const config = loadConfig();
  pool = createDbPool(config.databaseUrl);
  const seedCheck = await pool.query<{ organization_count: string; treasury_count: string }>(`
    SELECT
      (SELECT COUNT(*)::text FROM organizations WHERE id = $1) AS organization_count,
      (SELECT COUNT(*)::text FROM treasury_accounts WHERE id = $2) AS treasury_count
  `, [ids.organization, ids.treasury]);
  assert.equal(seedCheck.rows[0]?.organization_count, "1", "Database is not seeded: run npm run db:seed");
  assert.equal(seedCheck.rows[0]?.treasury_count, "1", "Database is not seeded: run npm run db:seed");

  const adapter = createSorobanAdapter(
    config.sorobanRpcUrl,
    config.sorobanContractId,
    config.stellarSignerSecret,
    config.stellarNetwork,
  );
  server = createApiServer({
    treasuryRepository: new TreasuryRepository(pool),
    paymentRequestService: new PaymentRequestService(pool),
    settlementService: new SettlementService(pool, adapter),
    workflowService: new WorkflowService(pool, adapter),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
}

async function cleanUp(): Promise<void> {
  if (!pool || createdPaymentIds.length === 0) return;
  const settlementIds = await pool.query<{ id: string }>(
    "SELECT id FROM settlements WHERE payment_request_id = ANY($1::uuid[])",
    [createdPaymentIds],
  );
  const entityIds = [...createdPaymentIds, ...settlementIds.rows.map((row) => row.id)];
  await pool.query("DELETE FROM audit_events WHERE entity_id = ANY($1::uuid[])", [entityIds]);
  await pool.query("DELETE FROM settlements WHERE payment_request_id = ANY($1::uuid[])", [createdPaymentIds]);
  await pool.query("DELETE FROM approvals WHERE payment_request_id = ANY($1::uuid[])", [createdPaymentIds]);
  await pool.query("DELETE FROM reservations WHERE payment_request_id = ANY($1::uuid[])", [createdPaymentIds]);
  await pool.query("DELETE FROM payment_requests WHERE id = ANY($1::uuid[])", [createdPaymentIds]);
}

test.before(async () => {
  if (!enabled) return;
  await startApi();
});

test.after(async () => {
  if (!enabled) return;
  await cleanUp();
  if (server) await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
  await pool?.end();
});

test("API workflow preserves policy evidence, authorization, idempotency, and honest settlement failure", { skip: !enabled }, async (context: TestContext) => {
  const key = `issue8-alpha-${Date.now()}`;
  const createPayload = requestBody(key);
  const created = await api<{ paymentRequest: { id: string; status: string; policyResult: { outcome: string; checks: Array<{ status: string }> } }; evaluation: { outcome: string } }>("/api/v1/payment-requests", {
    actor: ids.requester,
    method: "POST",
    body: createPayload,
  });
  assert.equal(created.status, 201);
  const createdData = success(created);
  createdPaymentIds.push(createdData.paymentRequest.id);
  assert.equal(createdData.paymentRequest.status, "pending_approval");
  assert.equal(createdData.evaluation.outcome, "pass");
  assert.ok(createdData.paymentRequest.policyResult.checks.every((check) => check.status === "pass"));
  await context.diagnostic(`Created ${createdData.paymentRequest.id} with a passing policy evaluation`);

  const replay = await api<typeof createdData>("/api/v1/payment-requests", {
    actor: ids.requester,
    method: "POST",
    body: createPayload,
  });
  assert.equal(replay.status, 200);
  assert.equal(success(replay).paymentRequest.id, createdData.paymentRequest.id);

  const requesterApprovals = await api<unknown[]>("/api/v1/approvals", { actor: ids.requester });
  failure(requesterApprovals, 403, "FORBIDDEN");
  const queue = await api<Array<{ id: string; policyResult: { outcome: string } }>>("/api/v1/approvals", { actor: ids.admin });
  assert.equal(queue.status, 200);
  assert.equal(success(queue).find((item) => item.id === createdData.paymentRequest.id)?.policyResult.outcome, "pass");

  const unauthorizedApproval = await api<unknown>(`/api/v1/payment-requests/${createdData.paymentRequest.id}/approval`, {
    actor: ids.requester,
    method: "POST",
    body: { idempotencyKey: `${key}-approval-requester`, decision: "approved" },
  });
  failure(unauthorizedApproval, 403, "FORBIDDEN");

  const approval = await api<{ paymentRequest: { status: string }; approval: { decision: string } }>(`/api/v1/payment-requests/${createdData.paymentRequest.id}/approval`, {
    actor: ids.admin,
    method: "POST",
    body: { idempotencyKey: `${key}-approval`, decision: "approved" },
  });
  assert.equal(approval.status, 201);
  assert.equal(success(approval).paymentRequest.status, "approved");
  assert.equal(success(approval).approval.decision, "approved");

  const settlement = await api<{ settlement: { status: string; failureCode: string | null; failureMessage: string | null } }>(`/api/v1/payment-requests/${createdData.paymentRequest.id}/settlement`, {
    actor: ids.admin,
    method: "POST",
    body: { idempotencyKey: `${key}-settlement` },
  });
  assert.equal(settlement.status, 201);
  assert.equal(success(settlement).settlement.status, "failed");
  assert.equal(success(settlement).settlement.failureCode, "STELLAR_NOT_CONFIGURED");
  assert.match(success(settlement).settlement.failureMessage ?? "", /signer[_ ]secret/i);

  const settlementReplay = await api<{ settlement: { status: string } }>(`/api/v1/payment-requests/${createdData.paymentRequest.id}/settlement`, {
    actor: ids.admin,
    method: "POST",
    body: { idempotencyKey: `${key}-settlement` },
  });
  assert.equal(settlementReplay.status, 200);
  assert.equal(success(settlementReplay).settlement.status, "failed");
  const conflictingSettlementReplay = await api<unknown>(`/api/v1/payment-requests/${createdData.paymentRequest.id}/settlement`, {
    actor: ids.admin,
    method: "POST",
    body: { idempotencyKey: `${key}-different-settlement` },
  });
  failure(conflictingSettlementReplay, 409, "SETTLEMENT_ALREADY_STARTED");

  const audit = await api<Array<{ eventType: string; payload: unknown }>>("/api/v1/audit", { actor: ids.admin });
  const auditEvents = success(audit).filter((event) => ["payment_request_created", "payment_request_approved", "settlement_failed"].includes(event.eventType));
  assert.ok(auditEvents.some((event) => event.eventType === "payment_request_created"));
  assert.ok(auditEvents.some((event) => event.eventType === "payment_request_approved"));
  assert.ok(auditEvents.some((event) => event.eventType === "settlement_failed"));
});

test("policy failures explain unauthorized budgets, reserve floors, and insufficient available funds", { skip: !enabled }, async () => {
  const scenarios = [
    { suffix: "unauthorized-budget", overrides: { categoryKey: "payroll" }, check: "category_allocation_match" },
    { suffix: "payroll-vendor", overrides: { allocationId: ids.payroll, categoryKey: "development" }, check: "category_allocation_match" },
    { suffix: "protected-floor", overrides: { allocationId: ids.payroll, categoryKey: "payroll", amount: amount(1) }, check: "available_funds" },
    { suffix: "insufficient-capacity", overrides: { allocationId: ids.beta, categoryKey: "development", amount: amount(4_201) }, check: "available_funds" },
  ];
  for (const scenario of scenarios) {
    const key = `issue8-${scenario.suffix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const result = await api<{ paymentRequest: { id: string; status: string; policyResult: { outcome: string; checks: Array<{ key: string; status: string; message: string }> } } }>("/api/v1/payment-requests", {
      actor: ids.requester,
      method: "POST",
      body: requestBody(key, scenario.overrides),
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const payment = success(result).paymentRequest;
    createdPaymentIds.push(payment.id);
    assert.equal(payment.status, "rejected");
    assert.equal(payment.policyResult.outcome, "fail");
    const failedCheck = payment.policyResult.checks.find((check) => check.key === scenario.check);
    assert.equal(failedCheck?.status, "fail");
    assert.ok(failedCheck?.message, `missing actionable message for ${scenario.suffix}`);
  }
});

test("release endpoint refuses to fake a reservation release without a configured signer", { skip: !enabled }, async () => {
  assert.ok(pool);
  const key = `issue8-release-${Date.now()}`;
  const created = await api<{ paymentRequest: { id: string } }>("/api/v1/payment-requests", {
    actor: ids.requester,
    method: "POST",
    body: requestBody(key),
  });
  const paymentId = success(created).paymentRequest.id;
  createdPaymentIds.push(paymentId);
  const reservation = await pool.query<{ id: string }>(`
    INSERT INTO reservations (payment_request_id, allocation_id, amount, status, soroban_reservation_id, expires_at)
    VALUES ($1, $2, $3, 'reserved', $4, now() + interval '1 hour')
    RETURNING id
  `, [paymentId, ids.alpha, amount(100), `test-reservation-${paymentId}`]);
  const reservationId = reservation.rows[0]?.id;
  assert.ok(reservationId);
  const release = await api<unknown>(`/api/v1/reservations/${reservationId}/cancel`, {
    actor: ids.requester,
    method: "POST",
    body: {},
  });
  failure(release, 503, "STELLAR_NOT_CONFIGURED");
  const persisted = await pool.query<{ status: string }>("SELECT status FROM reservations WHERE id = $1", [reservationId]);
  assert.equal(persisted.rows[0]?.status, "reserved");
});

test("live Stellar smoke flow is opt-in and requires explicit signer and contract configuration", { skip: !enabled || process.env.ASGARD_LIVE_STELLAR !== "1" }, async () => {
  const config = loadConfig();
  assert.ok(config.stellarSignerSecret, "ASGARD_LIVE_STELLAR=1 requires STELLAR_SIGNER_SECRET");
  assert.doesNotMatch(config.sorobanContractId, /X{5}/, "ASGARD_LIVE_STELLAR=1 requires a deployed Soroban contract ID");
  assert.equal(config.stellarNetwork, "testnet", "The live smoke flow is intentionally limited to Stellar Testnet");
  const key = `issue8-live-${Date.now()}`;
  const created = await api<{ paymentRequest: { id: string; status: string } }>("/api/v1/payment-requests", {
    actor: ids.requester,
    method: "POST",
    body: requestBody(key, { amount: amount(1) }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const paymentId = success(created).paymentRequest.id;
  createdPaymentIds.push(paymentId);
  assert.equal(success(created).paymentRequest.status, "pending_approval");
  const approval = await api<{ paymentRequest: { status: string } }>(`/api/v1/payment-requests/${paymentId}/approval`, {
    actor: ids.admin,
    method: "POST",
    body: { idempotencyKey: `${key}-approval`, decision: "approved" },
  });
  assert.equal(approval.status, 201, JSON.stringify(approval.body));
  const settlement = await api<{ settlement: { status: string; transactionHash: string | null; explorerUrl: string | null } }>(`/api/v1/payment-requests/${paymentId}/settlement`, {
    actor: ids.admin,
    method: "POST",
    body: { idempotencyKey: `${key}-settlement` },
  });
  assert.equal(settlement.status, 201, JSON.stringify(settlement.body));
  const record = success(settlement).settlement;
  assert.equal(record.status, "confirmed", JSON.stringify(record));
  assert.ok(record.transactionHash, "confirmed settlement must include a Stellar transaction hash");
  assert.match(record.explorerUrl ?? "", /stellar\.expert\/explorer\/testnet\/tx\//);

  assert.ok(pool);
  const reconciliation = createReconciliationWorker(pool, config.sorobanRpcUrl, config.sorobanContractId);
  const result = await reconciliation.runOnce();
  assert.equal(result.contractId, config.sorobanContractId);
});
