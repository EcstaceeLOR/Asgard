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
    { suffix: "insufficient-capacity", overrides: { allocationId: ids.beta, categoryKey: "development", amount: amount(15_001) }, check: "available_funds" },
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
  const reservation = await pool.query<{ id: string }>(
    "UPDATE reservations SET soroban_reservation_id = $2 WHERE payment_request_id = $1 RETURNING id",
    [paymentId, `test-reservation-${paymentId}`],
  );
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

async function balances(allocationId: string): Promise<{ reserved: bigint; spent: bigint }> {
  assert.ok(pool);
  const result = await pool.query<{ reserved: string; spent: string }>(
    "SELECT reserved_amount::text AS reserved, spent_amount::text AS spent FROM allocations WHERE id = $1",
    [allocationId],
  );
  return { reserved: BigInt(result.rows[0]?.reserved ?? -1), spent: BigInt(result.rows[0]?.spent ?? -1) };
}

interface Created { paymentRequest: { id: string; status: string; allocationId: string | null }; evaluation: { outcome: string; selection?: { reason: string; considered: unknown[] } } }

async function submit(label: string, overrides: Record<string, unknown> = {}): Promise<Created> {
  const key = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const created = await api<Created>("/api/v1/payment-requests", { actor: ids.requester, method: "POST", body: requestBody(key, overrides) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const data = success(created);
  createdPaymentIds.push(data.paymentRequest.id);
  return data;
}

test("simultaneous requests cannot commit more than a budget has available", { skip: !enabled }, async () => {
  assert.ok(pool);
  const before = await balances(ids.beta);
  await pool.query("UPDATE allocations SET limit_amount = reserved_amount + spent_amount + $2 WHERE id = $1", [ids.beta, amount(1_000)]);
  try {
    const results = await Promise.all([1, 2, 3, 4].map((n) => submit(`conflict-${n}`, { allocationId: ids.beta, amount: amount(600) })));
    assert.equal(results.filter((item) => item.evaluation.outcome === "pass").length, 1);
    assert.equal(results.filter((item) => item.paymentRequest.status === "rejected").length, 3);
    assert.equal((await balances(ids.beta)).reserved - before.reserved, BigInt(amount(600)));
    const winner = results.find((item) => item.evaluation.outcome === "pass");
    assert.ok(winner);

    const rejected = await api<unknown>(`/api/v1/payment-requests/${winner.paymentRequest.id}/approval`, {
      actor: ids.approver, method: "POST",
      body: { idempotencyKey: `${winner.paymentRequest.id}-reject`, decision: "rejected", reason: "Not needed" },
    });
    assert.equal(rejected.status, 201, JSON.stringify(rejected.body));
    assert.equal((await balances(ids.beta)).reserved, before.reserved);
  } finally {
    await pool.query("UPDATE allocations SET limit_amount = $2 WHERE id = $1", [ids.beta, amount(15_000)]);
  }
});

test("Asgard picks the budget, and never replaces one the requester named", { skip: !enabled }, async () => {
  const named = await submit("engine-named", { allocationId: null, purpose: "Contractor for Project Beta" });
  assert.equal(named.paymentRequest.allocationId, ids.beta);
  assert.equal(named.evaluation.outcome, "pass");
  assert.equal(named.evaluation.selection?.considered.length, 3);

  const tooLarge = await submit("engine-refused", { allocationId: null, purpose: "Contractor for Project Beta", amount: amount(15_001) });
  assert.equal(tooLarge.paymentRequest.allocationId, ids.beta);
  assert.equal(tooLarge.paymentRequest.status, "rejected");
});

test("cancelling a hold returns the money, and a settled hold becomes spending", { skip: !enabled }, async () => {
  assert.ok(pool);
  const before = await balances(ids.alpha);
  const cancelled = await submit("hold-cancel");
  const hold = await pool.query<{ id: string }>("SELECT id FROM reservations WHERE payment_request_id = $1", [cancelled.paymentRequest.id]);
  const release = await api<unknown>(`/api/v1/reservations/${hold.rows[0]?.id}/cancel`, { actor: ids.requester, method: "POST", body: {} });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  assert.deepEqual(await balances(ids.alpha), before);
  const status = await pool.query<{ status: string }>("SELECT status FROM payment_requests WHERE id = $1", [cancelled.paymentRequest.id]);
  assert.equal(status.rows[0]?.status, "cancelled");

  const settled = await submit("hold-settle");
  await pool.query("UPDATE reservations SET status = 'consumed' WHERE payment_request_id = $1", [settled.paymentRequest.id]);
  const after = await balances(ids.alpha);
  assert.equal(after.reserved, before.reserved);
  assert.equal(after.spent - before.spent, BigInt(amount(100)));
});

test("wallet connection maps a Stellar account to a workspace actor and organization renames are authorized", { skip: !enabled }, async () => {
  assert.ok(pool);
  const walletAddress = `G${"A".repeat(55)}`;
  const original = await pool.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [ids.organization]);
  const originalName = original.rows[0]?.name;
  assert.ok(originalName);

  try {
    const invalid = await api<unknown>("/api/v1/workspace/connect", {
      method: "POST",
      body: { walletAddress: "not-a-stellar-key", walletName: "Varial" },
    });
    failure(invalid, 400, "INVALID_INPUT");

    const connected = await api<{ actorId: string; organizationId: string; walletAddress: string; walletName: string | null; role: string }>("/api/v1/workspace/connect", {
      method: "POST",
      body: { walletAddress, walletName: "Varial" },
    });
    assert.equal(connected.status, 200, JSON.stringify(connected.body));
    const session = success(connected);
    assert.equal(session.organizationId, ids.organization);
    assert.equal(session.walletAddress, walletAddress);
    assert.equal(session.walletName, "Varial");
    assert.equal(session.role, "admin");

    const replay = await api<{ actorId: string }>("/api/v1/workspace/connect", {
      method: "POST",
      body: { walletAddress, walletName: "Varial" },
    });
    assert.equal(replay.status, 200);
    assert.equal(success(replay).actorId, session.actorId);

    const overview = await api<{ organizationName: string }>("/api/v1/treasury");
    assert.equal(overview.status, 200);
    assert.equal(success(overview).organizationName, originalName);

    const renamed = await api<{ organization: { id: string; name: string } }>("/api/v1/organization", {
      actor: session.actorId,
      method: "PATCH",
      body: { name: "Integration Workspace" },
    });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(success(renamed).organization.name, "Integration Workspace");

    const forbidden = await api<unknown>("/api/v1/organization", {
      actor: ids.requester,
      method: "PATCH",
      body: { name: "Unauthorized Rename" },
    });
    failure(forbidden, 403, "FORBIDDEN");

    const tooShort = await api<unknown>("/api/v1/organization", {
      actor: session.actorId,
      method: "PATCH",
      body: { name: "x" },
    });
    failure(tooShort, 400, "INVALID_INPUT");
  } finally {
    await pool.query("UPDATE organizations SET name = $2 WHERE id = $1", [ids.organization, originalName]);
    await pool.query("UPDATE users SET wallet_address = NULL, wallet_name = NULL WHERE wallet_address = $1", [walletAddress]);
  }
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
