import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Keypair, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { loadConfig } from "../src/config/env.js";
import { createApiServer } from "../src/api/server.js";
import { createDbPool } from "../src/db/client.js";
import { TreasuryRepository } from "../src/db/repositories/treasury.js";
import { PaymentRequestService } from "../src/services/payment-requests.js";
import { SettlementService } from "../src/services/settlement.js";
import { WorkflowService } from "../src/services/workflows.js";
import { AgentService } from "../src/services/agent.js";
import { InstructionReader } from "../src/services/ai-reader.js";
import { ManagerActionService, type ManagerAction } from "../src/services/manager-actions.js";
import { createContractSource } from "../src/stellar/contracts.js";
import { TestnetWorkspaceBuilder, type WorkspaceBuilder } from "../src/stellar/workspace-builder.js";
import { WorkspaceService } from "../src/services/workspaces.js";
import { StellarExecutionError, type ManagerCall, type SorobanSettlementAdapter } from "../src/stellar/types.js";
import { createReconciliationWorker, ReconciliationWorker } from "../src/services/reconciliation.js";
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

// The live test signs as the manager of a test contract, so it needs that wallet's key.
const managerWallet = process.env.ASGARD_LIVE_MANAGER_SECRET
  ? Keypair.fromSecret(process.env.ASGARD_LIVE_MANAGER_SECRET)
  : Keypair.random();
let pool: Pool | undefined;
let server: Server | undefined;
let baseUrl = "";
const createdPaymentIds: string[] = [];

function amount(whole: number): string {
  return String(whole * 10_000_000);
}

async function api<T>(path: string, options: { actor?: string; token?: string; method?: string; body?: unknown } = {}): Promise<{ status: number; body: ApiSuccess<T> | ApiFailure }> {
  const init: RequestInit = {
    method: options.method ?? "GET",
    headers: {
      ...(options.actor ? { "x-user-id": options.actor } : {}),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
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

let failNextBuild = false;
const fakeBuilder: WorkspaceBuilder = {
  asset: { code: "USDC", issuer: Keypair.random().publicKey(), contractId: StrKey.encodeContract(Buffer.alloc(32, 9)), decimals: 7 },
  testPayees: [{ name: "Dev Freelance", address: Keypair.random().publicKey() }],
  contractIdFor: (id) => StrKey.encodeContract(createHash("sha256").update(id).digest()),
  build: async () => {
    if (failNextBuild) { failNextBuild = false; throw new Error("the network is down (expected by the test)"); }
    return 5;
  },
  addTestMoney: async () => "d".repeat(64),
};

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

  const contracts = createContractSource(config.sorobanRpcUrl, config.stellarSignerSecret, config.stellarNetwork);
  // Without a Stellar key, workspaces are built without a real contract.
  const builder = config.stellarSignerSecret
    ? new TestnetWorkspaceBuilder(contracts, Keypair.fromSecret(config.stellarSignerSecret).publicKey(), config.sorobanContractId, null)
    : fakeBuilder;
  const paymentRequestService = new PaymentRequestService(pool, contracts);
  const settlementService = new SettlementService(pool, contracts);
  server = createApiServer({
    treasuryRepository: new TreasuryRepository(pool, { adminWallet: managerWallet.publicKey(), firstWalletIsAdmin: false }),
    auth: { sessionSecret: "integration-secret", trustUserHeader: true },
    paymentRequestService,
    settlementService,
    workflowService: new WorkflowService(pool, contracts),
    agentService: new AgentService(pool, new InstructionReader(null), paymentRequestService, settlementService, contracts),
    managerActionService: new ManagerActionService(pool, contracts, paymentRequestService, settlementService),
    workspaceService: new WorkspaceService(pool, builder, (error) => console.error(error)),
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

  // Anyone may look at the demo without signing in, but changing it needs its manager.
  const seen = success(await api<Array<{ id: string }>>("/api/v1/approvals"));
  assert.ok(seen.some((item) => item.id === createdData.paymentRequest.id));
  failure(await api("/api/v1/payment-requests", { method: "POST", body: requestBody(`${key}-visitor`) }), 401, "UNAUTHENTICATED");
  failure(await api("/api/v1/agent/instructions", { method: "POST", body: { instructionId: randomUUID(), messages: ["Pay Dev Freelance 1 USDC for Alpha hosting"] } }), 401, "UNAUTHENTICATED");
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
  const readyToSend = await api<Array<{ id: string; status: string }>>("/api/v1/approvals", { actor: ids.admin });
  assert.equal(success(readyToSend).find((item) => item.id === createdData.paymentRequest.id)?.status, "approved");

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

test("a backup amount is refused even though the money is there", { skip: !enabled }, async () => {
  assert.ok(pool);
  // 1,600 is left in the budget, but 1,500 of it is the backup amount.
  await pool.query("UPDATE allocations SET limit_amount = reserved_amount + spent_amount + protected_reserve_floor + $2 WHERE id = $1", [ids.beta, amount(100)]);
  try {
    const refused = await submit("backup-over", { allocationId: ids.beta, amount: amount(101) });
    assert.equal(refused.evaluation.outcome, "fail");
    const allowed = await submit("backup-within", { allocationId: ids.beta, amount: amount(100) });
    assert.equal(allowed.evaluation.outcome, "pass");
  } finally {
    await pool.query("UPDATE allocations SET limit_amount = $2 WHERE id = $1", [ids.beta, amount(15_000)]);
  }
});

test("simultaneous requests cannot commit more than a budget has available", { skip: !enabled }, async () => {
  assert.ok(pool);
  const before = await balances(ids.beta);
  await pool.query("UPDATE allocations SET limit_amount = reserved_amount + spent_amount + protected_reserve_floor + $2 WHERE id = $1", [ids.beta, amount(1_000)]);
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

interface Session { actorId: string; role: string; token: string }

async function login(wallet: Keypair, signer: Keypair = wallet): Promise<{ status: number; body: ApiSuccess<Session> | ApiFailure; replay: () => Promise<{ status: number; body: ApiSuccess<Session> | ApiFailure }> }> {
  const walletAddress = wallet.publicKey();
  const challenge = success(await api<{ challengeId: string; message: string }>("/api/v1/session/challenge", { method: "POST", body: { walletAddress } }));
  const signature = Buffer.from(signer.signMessage(challenge.message)).toString("base64");
  const connect = () => api<Session>("/api/v1/session/connect", { method: "POST", body: { walletAddress, challengeId: challenge.challengeId, signature } });
  return { ...await connect(), replay: connect };
}

test("only the financial manager's signed wallet becomes admin", { skip: !enabled }, async () => {
  assert.ok(pool);
  const visitorWallet = Keypair.random();
  const original = await pool.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [ids.organization]);
  try {
    failure(await login(managerWallet, visitorWallet), 401, "UNAUTHENTICATED");

    const manager = await login(managerWallet);
    assert.equal(success(manager).role, "admin");
    assert.equal(success(manager).actorId, ids.admin);
    failure(await manager.replay(), 401, "UNAUTHENTICATED");

    const visitor = success(await login(visitorWallet));
    assert.notEqual(await organizationOf(visitor.actorId), ids.organization, "a visitor never joins the demo");
    assert.equal(success(await login(visitorWallet)).actorId, visitor.actorId);

    const rename = (token: string, name: string) => api<{ organization: { name: string } }>("/api/v1/organization", { token, method: "PATCH", body: { name } });
    assert.equal((await rename(visitor.token, "Their own company")).status, 200);
    assert.equal((await pool.query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [ids.organization])).rows[0]?.name, original.rows[0]?.name);
    failure(await rename(`${success(manager).token}x`, "Taken over"), 401, "SESSION_EXPIRED");
    failure(await rename(success(manager).token, "x"), 400, "INVALID_INPUT");
    assert.equal(success(await rename(success(manager).token, "Integration Workspace")).organization.name, "Integration Workspace");

    await assert.rejects(pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [ids.requester]), /users_one_admin_per_organization/);
  } finally {
    await pool.query("UPDATE organizations SET name = $2 WHERE id = $1", [ids.organization, original.rows[0]?.name]);
    await pool.query("UPDATE users SET wallet_address = NULL, wallet_name = NULL WHERE id = $1", [ids.admin]);
    await removeWorkspace(visitorWallet);
    await pool.query("DELETE FROM wallet_auth_challenges WHERE wallet_address = ANY($1)", [[managerWallet.publicKey(), visitorWallet.publicKey()]]);
  }
});

async function organizationOf(actorId: string): Promise<string | undefined> {
  return (await pool?.query<{ id: string }>("SELECT organization_id AS id FROM users WHERE id = $1", [actorId]))?.rows[0]?.id;
}

async function removeWorkspace(wallet: Keypair): Promise<void> {
  assert.ok(pool);
  const id = (await pool.query<{ id: string }>("SELECT organization_id AS id FROM users WHERE wallet_address = $1", [wallet.publicKey()])).rows[0]?.id;
  if (!id || id === ids.organization) return;
  await pool.query("DELETE FROM reconciliation_cursors WHERE contract_id IN (SELECT soroban_contract_id FROM treasury_accounts WHERE organization_id = $1)", [id]);
  await pool.query("DELETE FROM audit_events WHERE organization_id = $1", [id]);
  await pool.query("DELETE FROM organizations WHERE id = $1", [id]);
}

interface Workspace { name: string; state: string; testMoney: { timesLeft: number; payees: Array<{ name: string; address: string }> } | null }

async function openWorkspace(actor: { token: string }, name: string): Promise<Workspace> {
  let workspace = success(await api<Workspace>("/api/v1/workspace", { ...actor, method: "POST", body: { name } }));
  for (let tries = 0; workspace.state === "setting_up" && tries < 120; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    workspace = success(await api<Workspace>("/api/v1/workspace", actor));
  }
  return workspace;
}

test("a visitor's own workspace starts empty and is closed to everyone else", { skip: !enabled || process.env.ASGARD_LIVE_STELLAR === "1" }, async () => {
  assert.ok(pool);
  const [first, second, former] = [Keypair.random(), Keypair.random(), Keypair.random()];
  // A wallet that joined the demo before visitors had workspaces.
  const old = (await pool.query<{ id: string }>(`
    INSERT INTO users (organization_id, email, display_name, role, wallet_address) VALUES ($1, 'former@example.test', 'Former', 'requester', $2) RETURNING id
  `, [ids.organization, former.publicKey()])).rows[0]?.id;
  try {
    const session = success(await login(first));
    const actor = { token: session.token };
    assert.equal(session.role, "admin");
    assert.equal(success(await api<Workspace>("/api/v1/workspace", actor)).state, "new");
    failure(await api("/api/v1/treasury", actor), 409, "WORKSPACE_NOT_READY");
    failure(await api("/api/v1/workspace", { ...actor, method: "POST", body: { name: "x" } }), 400, "INVALID_INPUT");
    failure(await api("/api/v1/workspace/test-money", { ...actor, method: "POST" }), 409, "WORKSPACE_NOT_READY");

    failNextBuild = true;
    assert.equal((await openWorkspace(actor, "Arcadia Labs")).state, "failed");
    const opened = await openWorkspace(actor, "Arcadia Labs");
    assert.equal(opened.state, "ready");
    assert.equal(opened.name, "Arcadia Labs");
    assert.equal(success(await login(first)).actorId, session.actorId, "the same wallet comes back to the same workspace");

    const mine = success(await api<{ organizationName: string; treasury: { id: string }; asset: { id: string }; allocations: unknown[] }>("/api/v1/treasury", actor));
    assert.equal(mine.organizationName, "Arcadia Labs");
    assert.equal(mine.allocations.length, 0);
    const directory = success(await api<{ payees: unknown[]; categories: unknown[] }>("/api/v1/directory", actor));
    assert.equal(directory.payees.length, 0);
    assert.equal(directory.categories.length, 4);
    assert.equal(success(await api<{ transactions: unknown[] }>("/api/v1/payment-history", actor)).transactions.length, 0);
    assert.equal(success(await api<unknown[]>("/api/v1/reservations", actor)).length, 0);

    // The demo, seen without signing in, is unchanged. Its records are out of reach from here.
    const demo = success(await api<{ treasury: { id: string }; allocations: unknown[] }>("/api/v1/treasury"));
    assert.equal(demo.treasury.id, ids.treasury);
    assert.equal(demo.allocations.length, 3);
    failure(await api(`/api/v1/allocations/${ids.alpha}`, actor), 404, "NOT_FOUND");
    failure(await api("/api/v1/payment-requests", { ...actor, method: "POST", body: requestBody(`cross-${randomUUID()}`) }), 403, "FORBIDDEN");
    failure(await api("/api/v1/payment-requests", {
      ...actor, method: "POST", body: requestBody(`borrow-${randomUUID()}`, { treasuryId: mine.treasury.id, assetId: mine.asset.id }),
    }), 404, "NOT_FOUND");
    const demoPayment = success(await api<Array<{ paymentRequestId: string }>>("/api/v1/reservations"))[0]?.paymentRequestId;
    assert.ok(demoPayment, "earlier tests left a hold in the demo");
    failure(await api(`/api/v1/payment-requests/${demoPayment}`, actor), 403, "FORBIDDEN");

    for (let left = 4; left >= 0; left -= 1) {
      assert.equal((await api("/api/v1/workspace/test-money", { ...actor, method: "POST" })).status, 201);
      assert.equal(success(await api<Workspace>("/api/v1/workspace", actor)).testMoney?.timesLeft, left);
    }
    failure(await api("/api/v1/workspace/test-money", { ...actor, method: "POST" }), 409, "LIMIT_REACHED");
    failure(await api("/api/v1/workspace/test-money", { actor: ids.admin, method: "POST" }), 403, "FORBIDDEN");

    const other = { token: success(await login(second)).token };
    await openWorkspace(other, "Lumos");
    assert.equal(success(await api<{ organizationName: string }>("/api/v1/treasury", other)).organizationName, "Lumos");
    assert.ok(!JSON.stringify(success(await api("/api/v1/audit", other))).includes("Arcadia"));

    const returned = success(await login(former));
    assert.notEqual(returned.actorId, old);
    assert.notEqual(await organizationOf(returned.actorId), ids.organization);
    assert.equal((await pool.query("SELECT 1 FROM users WHERE id = $1", [old])).rowCount, 1, "their past requests keep their author");
  } finally {
    for (const wallet of [first, second, former]) await removeWorkspace(wallet);
    await pool.query("DELETE FROM users WHERE id = $1", [old]);
    await pool.query("DELETE FROM wallet_auth_challenges WHERE wallet_address = ANY($1)", [[first, second, former].map((wallet) => wallet.publicKey())]);
  }
});

interface AgentReply {
  kind: "question" | "result";
  question?: string;
  payments?: Array<{ paymentRequestId: string; outcome: string; explanation: string; budget: string | null; explorerUrl: string | null; selection: { considered: unknown[] } | null }>;
}

async function instruct(actor: { actor?: string; token?: string }, ...messages: string[]): Promise<AgentReply> {
  const reply = success(await api<AgentReply>("/api/v1/agent/instructions", {
    ...actor, method: "POST", body: { instructionId: randomUUID(), messages },
  }));
  createdPaymentIds.push(...(reply.payments ?? []).map((item) => item.paymentRequestId));
  return reply;
}

test("the agent asks, holds money and waits, but never pays without a signed limit", { skip: !enabled }, async () => {
  const actor = { actor: ids.requester };
  const start = await balances(ids.beta);
  const asked = await instruct(actor, "Pay Dev Freelance 12 USDC");
  assert.match(asked.question ?? "", /What kind of expense/);
  assert.equal((await balances(ids.beta)).reserved, start.reserved, "a question must not hold money");

  const [held] = (await instruct(actor, "Pay Dev Freelance 12 USDC", "development for Beta")).payments ?? [];
  assert.equal(held?.outcome, "needs_approval");
  assert.equal(held?.budget, "Project Beta");
  assert.equal(held?.selection?.considered.length, 3);
  assert.equal((await balances(ids.beta)).reserved - start.reserved, BigInt(amount(12)));

  const [refused] = (await instruct(actor, "Pay Dev Freelance 5,001 USDC for the Beta website")).payments ?? [];
  assert.equal(refused?.outcome, "refused");

  const grant = { type: "grant_mandate", allocationId: ids.beta, scope: "members", maxPayment: amount(1), totalLimit: amount(1), expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  failure(await api("/api/v1/wallet-actions", { ...actor, method: "POST", body: grant }), 403, "FORBIDDEN");
  const unlock = { type: "set_backup_amount", allocationId: ids.beta, amount: "0", reason: "Not mine to unlock" };
  failure(await api("/api/v1/wallet-actions", { ...actor, method: "POST", body: unlock }), 403, "FORBIDDEN");
});

test("a clear payment goes ahead while a misspelt one waits, and is never repeated", { skip: !enabled }, async () => {
  const actor = { actor: ids.requester };
  const text = "Pay Dev Freelance 3 USDC for the Beta website and pay pivel hub 2 USDC for the Beta logo";
  const send = async (messages: string[], only?: string[]) => {
    const reply = success(await api<AgentReply & { remaining?: { message: string; question: string; recipientIds: string[] } }>("/api/v1/agent/instructions", {
      ...actor, method: "POST", body: { instructionId: randomUUID(), messages, ...(only ? { only } : {}) },
    }));
    createdPaymentIds.push(...(reply.payments ?? []).map((item) => item.paymentRequestId));
    return reply;
  };
  const start = (await balances(ids.beta)).reserved;
  const first = await send([text]);
  assert.deepEqual(first.payments?.map((item) => item.outcome), ["needs_approval"]);
  assert.match(first.remaining?.question ?? "", /Did you mean Pixel Hub/);
  assert.equal((await balances(ids.beta)).reserved - start, BigInt(amount(3)));

  const { message = "", recipientIds = [] } = first.remaining ?? {};
  const repeated = await send([message, text.replace("pivel", "pixel")], recipientIds);
  assert.match(repeated.question ?? "", /avoid paying twice/);
  assert.equal((await balances(ids.beta)).reserved - start, BigInt(amount(3)));
  assert.equal((await send([message, "yes"], recipientIds)).payments?.length, 1);
  assert.equal((await balances(ids.beta)).reserved - start, BigInt(amount(5)));
});

test("a backup amount changes only when the contract accepted the manager's signature", { skip: !enabled }, async () => {
  assert.ok(pool);
  const db = pool;
  const floor = async () => (await db.query<{ floor: string }>("SELECT protected_reserve_floor::text AS floor FROM allocations WHERE id = $1", [ids.beta])).rows[0]?.floor;
  const user = (await db.query<{ id: string; wallet_address: string | null }>("SELECT id, wallet_address FROM users WHERE id = $1", [ids.admin])).rows[0];
  assert.ok(user);
  const wallet = Keypair.random().publicKey();
  const original = await floor();
  let landed = false;
  let send: () => Promise<{ transactionHash: string }> = async () => ({ transactionHash: "b".repeat(64) });
  const fake = {
    manager: async () => wallet,
    prepareForWallet: async () => ({ transactionXdr: "", transactionHash: "b".repeat(64), networkPassphrase: "" }),
    submitSigned: () => send(),
    confirmed: async () => landed,
  } as unknown as SorobanSettlementAdapter;
  const service = new ManagerActionService(db, () => fake, null as never, null as never);
  const change = async (value: number) => service.submit(user.id,
    (await service.prepare(user.id, { type: "set_backup_amount", allocationId: ids.beta, amount: BigInt(amount(value)), reason: "Late invoice" })).actionId, "signed");
  await db.query("UPDATE users SET wallet_address = $2 WHERE id = $1", [user.id, wallet]);
  try {
    await change(500);
    assert.equal(await floor(), amount(500));
    const event = await db.query<{ payload: { reason: string } }>("SELECT payload FROM audit_events WHERE event_type = 'backup_amount_changed' ORDER BY occurred_at DESC LIMIT 1");
    assert.equal(event.rows[0]?.payload.reason, "Late invoice");

    await assert.rejects(change(15_001), /cannot be more than what is left/);
    send = async () => { throw new StellarExecutionError("refused", "SOROBAN_TRANSACTION_FAILED", false); };
    await assert.rejects(change(0), /refused/);
    assert.equal(await floor(), amount(500), "a refused change must leave the money locked");

    // The reply was lost, so the contract is asked what really happened.
    send = async () => { throw new StellarExecutionError("timeout", "SOROBAN_NETWORK_ERROR", true); };
    await assert.rejects(change(100), /timeout/);
    assert.equal(await floor(), amount(500));
    landed = true;
    await change(100);
    assert.equal(await floor(), amount(100));
  } finally {
    await db.query("UPDATE allocations SET protected_reserve_floor = $2 WHERE id = $1", [ids.beta, original]);
    await db.query("UPDATE users SET wallet_address = $2 WHERE id = $1", [user.id, user.wallet_address]);
  }
});

test("the manager creates a budget, funds it, adds a payee and removes it, all signed", { skip: !enabled }, async () => {
  assert.ok(pool);
  const db = pool;
  const user = (await db.query<{ id: string; wallet_address: string | null }>("SELECT id, wallet_address FROM users WHERE id = $1", [ids.admin])).rows[0];
  assert.ok(user);
  const wallet = Keypair.random().publicKey();
  const newcomer = Keypair.random().publicKey();
  const calls: ManagerCall[] = [];
  let send: () => Promise<{ transactionHash: string }> = async () => ({ transactionHash: "c".repeat(64) });
  let canReceive = false;
  let unallocated = 0n;
  let nextNumber = 90;
  const fake = {
    manager: async () => wallet,
    prepareForWallet: async (_wallet: string, call: ManagerCall) => {
      calls.push(call);
      return { transactionXdr: "", transactionHash: "c".repeat(64), networkPassphrase: "" };
    },
    submitSigned: () => send(),
    confirmed: async () => false,
    nextBudgetNumber: async () => nextNumber++,
    unassignedAmount: async () => unallocated,
    canReceive: async () => canReceive,
  } as unknown as SorobanSettlementAdapter;
  const service = new ManagerActionService(db, () => fake, null as never, null as never);
  const sign = async (action: ManagerAction) => service.submit(user.id, (await service.prepare(user.id, action)).actionId, "signed");
  const limits = async () => Object.fromEntries((await db.query<{ id: string; total: string }>(
    "SELECT id, limit_amount::text AS total FROM allocations WHERE status = 'active'",
  )).rows.map((row) => [row.id, row.total]));
  const directory = async () => success(await api<{ payees: Array<{ id: string; displayName: string; allocationIds: string[] }> }>("/api/v1/directory")).payees;
  const budget = {
    type: "create_budget" as const, name: "Marketing & Ads", description: null, amount: BigInt(amount(1_000)), backupAmount: BigInt(amount(100)),
    maxPayment: BigInt(amount(300)), categoryKeys: ["development"], recipientIds: [ids.devRecipient],
  };
  const before = await limits();
  let budgetId = "";
  await db.query("UPDATE users SET wallet_address = $2 WHERE id = $1", [user.id, wallet]);
  // Left over from an earlier contract, which had already used the number the new budget gets.
  const old = (await db.query<{ id: string }>(`
    INSERT INTO allocations (treasury_id, allocation_key, name, soroban_allocation_id, limit_amount, status)
    SELECT treasury_id, 'earlier_contract', 'Earlier contract', 91, 0, 'archived' FROM allocations WHERE id = $1 RETURNING id
  `, [ids.alpha])).rows[0]?.id;
  try {
    await assert.rejects(sign({ ...budget, name: "project alpha" }), /already have a budget/);
    await assert.rejects(sign({ ...budget, maxPayment: 0n }), /largest single payment/);
    await assert.rejects(sign({ ...budget, amount: 0n }), /backup amount cannot be more/);
    await assert.rejects(sign(budget), /do not have that much unallocated money/);
    unallocated = BigInt(amount(1_000));
    send = async () => { throw new StellarExecutionError("refused", "SOROBAN_TRANSACTION_FAILED", false); };
    await assert.rejects(sign(budget), /refused/);
    assert.deepEqual(await limits(), before, "a refused budget must not move any money");

    send = async () => ({ transactionHash: "c".repeat(64) });
    await sign(budget);
    const created = calls.at(-1);
    assert.ok(created?.method === "create_budget");
    assert.equal(created.name, "marketing_ads");
    assert.equal(created.allocationId, 91);
    budgetId = (await db.query<{ id: string }>("SELECT id FROM allocations WHERE name = 'Marketing & Ads'")).rows[0]?.id ?? "";
    assert.equal((await limits())[budgetId], amount(1_000));
    assert.equal((await limits())[ids.alpha], before[ids.alpha], "other budgets keep their money");

    const payee = { type: "set_payee" as const, name: "Ada Prints", address: newcomer, allocationIds: [budgetId] };
    await assert.rejects(sign({ ...payee, address: "GABC" }), /not a Stellar wallet address/);
    await assert.rejects(sign({ ...payee, name: "dev freelance" }), /already has that name/);
    await assert.rejects(sign(payee), /cannot receive USDC yet/);
    canReceive = true;
    await sign(payee);
    const added = (await directory()).find((item) => item.displayName === "Ada Prints");
    assert.deepEqual(added?.allocationIds, [budgetId]);
    await sign({ ...payee, allocationIds: [] });
    assert.equal((await directory()).some((item) => item.displayName === "Ada Prints"), false);

    const add = { type: "add_money" as const, allocationId: budgetId, amount: BigInt(amount(250)) };
    unallocated = BigInt(amount(249));
    await assert.rejects(sign(add), /do not have that much unallocated money/);
    unallocated = BigInt(amount(250));
    await sign(add);
    assert.equal((await limits())[budgetId], amount(1_250));

    const remove = { type: "remove_budget" as const, allocationId: budgetId };
    await db.query("UPDATE allocations SET protected_reserve_floor = 0, reserved_amount = 1 WHERE id = $1", [budgetId]);
    await assert.rejects(sign(remove), /holding money/);
    await db.query("UPDATE allocations SET reserved_amount = 0 WHERE id = $1", [budgetId]);
    await sign(remove);
    assert.deepEqual(calls.at(-1), { method: "remove_budget", allocationId: created.allocationId });
    assert.deepEqual(await limits(), before, "removing a budget leaves the others alone");
    const kept = await db.query("SELECT 1 FROM allocations WHERE id = $1 AND status = 'archived'", [budgetId]);
    assert.equal(kept.rowCount, 1, "the record stays for history");

    // With nothing unallocated, a budget can still be made and waits for its money.
    unallocated = 0n;
    await sign({ ...budget, name: "Waiting", amount: 0n, backupAmount: 0n });
    const waiting = (await db.query<{ id: string }>("SELECT id FROM allocations WHERE name = 'Waiting'")).rows[0]?.id ?? "";
    assert.equal((await limits())[waiting], "0");
    await db.query("DELETE FROM policy_configs WHERE allocation_id = $1", [waiting]);
    await db.query("DELETE FROM allocations WHERE id = $1", [waiting]);
  } finally {
    if (budgetId) {
      await db.query("DELETE FROM policy_configs WHERE allocation_id = $1", [budgetId]);
      await db.query("DELETE FROM allocations WHERE id = $1", [budgetId]);
    }
    await db.query("DELETE FROM recipients WHERE stellar_address = $1", [newcomer]);
    await db.query("DELETE FROM allocations WHERE id = $1", [old]);
    await db.query("UPDATE allocations SET limit_amount = $2 WHERE id = $1", [ids.alpha, before[ids.alpha]]);
    await db.query("UPDATE users SET wallet_address = $2 WHERE id = $1", [user.id, user.wallet_address]);
  }
});

test("every event of one transaction is recorded, once", { skip: !enabled }, async () => {
  assert.ok(pool);
  const contractId = (await pool.query<{ id: string }>("SELECT soroban_contract_id AS id FROM treasury_accounts WHERE organization_id = (SELECT id FROM organizations WHERE is_demo)")).rows[0]?.id;
  assert.ok(contractId);
  const saved = (await pool.query("SELECT * FROM reconciliation_cursors WHERE contract_id = $1", [contractId])).rows[0];
  const event = (id: string) => ({ id, type: "contract", ledger: 50, transactionIndex: 1, operationIndex: 0, topic: [xdr.ScVal.scvSymbol("treasury_deposit")], value: null, txHash: "e".repeat(64) });
  const rpc = {
    getLatestLedger: async () => ({ sequence: 100 }),
    getHealth: async () => ({ oldestLedger: 1 }),
    getEvents: async () => ({ events: [event("test-event-1"), event("test-event-2")], cursor: "test" }),
  };
  const worker = new ReconciliationWorker(pool, rpc as never, contractId);
  const rewind = () => pool?.query(`
    INSERT INTO reconciliation_cursors (contract_id, next_ledger) VALUES ($1, 1)
    ON CONFLICT (contract_id) DO UPDATE SET next_ledger = 1
  `, [contractId]);
  try {
    await rewind();
    assert.equal((await worker.runOnce()).eventsInserted, 2);
    const history = success(await api<Array<{ eventType: string; payload: { transactionHash?: string } }>>("/api/v1/audit"));
    assert.equal(history.filter((item) => item.eventType === "treasury_deposit" && item.payload.transactionHash === "e".repeat(64)).length, 2, "History names each event and links to it");
    await rewind();
    assert.equal((await worker.runOnce()).eventsInserted, 0, "seen again, but not recorded twice");
  } finally {
    await pool.query("DELETE FROM soroban_events WHERE event_id LIKE 'test-event-%'");
    if (saved) await pool.query("UPDATE reconciliation_cursors SET next_ledger = $2, event_cursor = $3 WHERE contract_id = $1", [contractId, saved.next_ledger, saved.event_cursor]);
    else await pool.query("DELETE FROM reconciliation_cursors WHERE contract_id = $1", [contractId]);
  }
});

test("an agent payment with an unknown outcome is not offered for approval again", { skip: !enabled }, async () => {
  assert.ok(pool);
  const evidence = { transactionHash: "a".repeat(64), ledger: 1, explorerUrl: "", events: [] };
  const outcomes: Array<[StellarExecutionError, boolean, string]> = [
    [new StellarExecutionError("offline", "SOROBAN_NETWORK_ERROR", true, "b".repeat(64)), true, "settling"],
    [new StellarExecutionError("over the limit", "SOROBAN_NETWORK_ERROR", true), false, "pending_approval"],
  ];
  for (const [error, handled, status] of outcomes) {
    const adapter = {
      signerPublicKey: () => managerWallet.publicKey(), manager: async () => null,
      reserve: async () => evidence, agentPay: async () => { throw error; },
    } as unknown as SorobanSettlementAdapter;
    const key = `agent-unknown-${randomUUID()}`;
    const { paymentRequest } = await new PaymentRequestService(pool, () => adapter).create(ids.requester, {
      requestKey: key, idempotencyKey: key, treasuryId: ids.treasury, assetId: ids.asset, allocationId: ids.beta,
      recipientId: ids.devRecipient, amount: 10_000_000n, purpose: "Unknown outcome", categoryKey: "development", expiresAt: null,
    });
    createdPaymentIds.push(paymentRequest.id);
    assert.equal(await new SettlementService(pool, () => adapter).payUnderMandate(paymentRequest.id), handled);
    const stored: { rows: Array<{ status: string }> } = await pool.query("SELECT status FROM payment_requests WHERE id = $1", [paymentRequest.id]);
    assert.equal(stored.rows[0]?.status, status);
  }
});

test("live Stellar flow: only the manager's wallet approves, and the agent pays only within its signed limit", { skip: !enabled || process.env.ASGARD_LIVE_STELLAR !== "1" }, async (context: TestContext) => {
  const config = loadConfig();
  assert.equal(config.stellarNetwork, "testnet", "The live flow is intentionally limited to Stellar Testnet");
  assert.ok(process.env.ASGARD_LIVE_MANAGER_SECRET, "ASGARD_LIVE_STELLAR=1 requires ASGARD_LIVE_MANAGER_SECRET, the manager wallet of a test contract");
  assert.ok(pool);

  const walletAddress = managerWallet.publicKey();
  const challenge = success(await api<{ challengeId: string; message: string }>("/api/v1/session/challenge", { method: "POST", body: { walletAddress } }));
  const session = success(await api<{ token: string; role: string }>("/api/v1/session/connect", { method: "POST", body: {
    walletAddress, challengeId: challenge.challengeId, signature: Buffer.from(managerWallet.signMessage(challenge.message)).toString("base64"),
  } }));
  assert.equal(session.role, "admin");
  const manager = { token: session.token };

  const sign = async (action: Record<string, unknown>, signer = managerWallet) => {
    const prepared = success(await api<{ actionId: string; transactionXdr: string; networkPassphrase: string }>("/api/v1/wallet-actions", { ...manager, method: "POST", body: action }));
    const transaction = TransactionBuilder.fromXDR(prepared.transactionXdr, prepared.networkPassphrase);
    transaction.sign(signer);
    return api<{ transactionHash: string; settlement: { status: string; transactionHash: string } | null }>(
      `/api/v1/wallet-actions/${prepared.actionId}`, { ...manager, method: "POST", body: { signedTransactionXdr: transaction.toXDR() } });
  };

  // 1. An approval needs the manager's own signature; the server's key and a wrong key are refused.
  const key = `live-${Date.now()}`;
  const created = success(await api<{ paymentRequest: { id: string } }>("/api/v1/payment-requests", { actor: ids.requester, method: "POST", body: requestBody(key, { amount: amount(1) }) }));
  const paymentId = created.paymentRequest.id;
  createdPaymentIds.push(paymentId);
  const start = await balances(ids.alpha);
  failure(await api(`/api/v1/payment-requests/${paymentId}/approval`, { ...manager, method: "POST", body: { idempotencyKey: key, decision: "approved" } }), 409, "WALLET_SIGNATURE_REQUIRED");
  const approve = { type: "approve_payment", paymentRequestId: paymentId };
  assert.equal((await sign(approve, Keypair.random())).status, 502);
  const approved = success(await sign(approve));
  assert.equal(approved.settlement?.status, "confirmed", JSON.stringify(approved));
  context.diagnostic(`Wallet approval ${approved.transactionHash}`);
  context.diagnostic(`Payment ${approved.settlement?.transactionHash}`);
  const afterApproval = await balances(ids.alpha);
  assert.equal(start.reserved - afterApproval.reserved, BigInt(amount(1)));
  assert.equal(afterApproval.spent - start.spent, BigInt(amount(1)));

  // 2. Inside the signed limit the agent pays; above it, or after it is revoked, it waits.
  const granted = success(await sign({ type: "grant_mandate", allocationId: ids.alpha, scope: "manager", maxPayment: amount(2), totalLimit: amount(3), expiresAt: new Date(Date.now() + 3_600_000).toISOString() }));
  context.diagnostic(`Agent limit ${granted.transactionHash}`);
  const outcome = async (actor: { actor?: string; token?: string }, text: string) => (await instruct(actor, text)).payments?.[0];
  const paid = await outcome(manager, "Pay Dev Freelance 2 USDC for the Alpha website");
  assert.equal(paid?.outcome, "paid", JSON.stringify(paid));
  context.diagnostic(`Agent payment ${paid?.explorerUrl}`);
  assert.equal((await balances(ids.alpha)).spent - afterApproval.spent, BigInt(amount(2)));
  assert.match((await outcome(manager, "Pay Dev Freelance 2 USDC for Alpha hosting"))?.explanation ?? "", /left to spend/);
  assert.match((await outcome({ actor: ids.requester }, "Pay Dev Freelance 1 USDC for Alpha hosting"))?.explanation ?? "", /own instructions/);
  success(await sign({ type: "revoke_mandate", allocationId: ids.alpha }));
  assert.equal((await outcome(manager, "Pay Dev Freelance 1 USDC for Alpha hosting"))?.outcome, "needs_approval");

  // 3. Only the manager's signature unlocks the backup amount, on the contract and in the app.
  const before = (await pool.query<{ floor: string }>("SELECT protected_reserve_floor::text AS floor FROM allocations WHERE id = $1", [ids.alpha])).rows[0]?.floor ?? "0";
  const lowered = (BigInt(before) - BigInt(amount(1))).toString();
  const unlocked = success(await sign({ type: "set_backup_amount", allocationId: ids.alpha, amount: lowered, reason: "Live test" }));
  context.diagnostic(`Backup amount unlocked ${unlocked.transactionHash}`);
  success(await sign({ type: "set_backup_amount", allocationId: ids.alpha, amount: before, reason: "Live test, put back" }));

  const result = await createReconciliationWorker(pool, config.sorobanRpcUrl, config.sorobanContractId).runOnce();
  assert.ok(result.scannedTo >= result.scannedFrom);
});

test("live Stellar flow: a new wallet opens its own workspace and uses all of it", { skip: !enabled || process.env.ASGARD_LIVE_STELLAR !== "1" }, async (context: TestContext) => {
  assert.ok(pool);
  const wallet = Keypair.random();
  const actor = { token: success(await login(wallet)).token };
  const opened = await openWorkspace(actor, "Live test company");
  assert.equal(opened.state, "ready");
  const overview = async () => success(await api<{ treasury: { sorobanContractId: string }; allocations: Array<{ id: string; name: string; limitAmount: string; spentAmount: string }> }>("/api/v1/treasury", actor));
  const free = async () => success(await api<{ contract: { unassignedAmount: string } | null }>("/api/v1/directory", actor)).contract?.unassignedAmount;
  context.diagnostic(`Workspace contract ${(await overview()).treasury.sorobanContractId}`);
  assert.equal(await free(), "0");

  const added = success(await api<{ transactionHash: string }>("/api/v1/workspace/test-money", { ...actor, method: "POST" }));
  context.diagnostic(`Test money ${added.transactionHash}`);
  assert.equal(await free(), amount(10_000));

  const sign = async (action: Record<string, unknown>) => {
    const prepared = success(await api<{ actionId: string; transactionXdr: string; networkPassphrase: string }>("/api/v1/wallet-actions", { ...actor, method: "POST", body: action }));
    const transaction = TransactionBuilder.fromXDR(prepared.transactionXdr, prepared.networkPassphrase);
    transaction.sign(wallet);
    return success(await api<{ transactionHash: string; settlement: { status: string } | null }>(
      `/api/v1/wallet-actions/${prepared.actionId}`, { ...actor, method: "POST", body: { signedTransactionXdr: transaction.toXDR() } }));
  };
  await sign({ type: "create_budget", name: "Website", description: null, amount: amount(1_000), backupAmount: amount(100), maxPayment: amount(500), categoryKeys: ["development"], recipientIds: [] });
  const budgetId = (await overview()).allocations[0]?.id ?? "";
  const payee = opened.testMoney?.payees[0];
  assert.ok(payee);
  await sign({ type: "set_payee", name: payee.name, address: payee.address, allocationIds: [budgetId] });
  await sign({ type: "add_money", allocationId: budgetId, amount: amount(500) });
  assert.equal(await free(), amount(8_500));
  await sign({ type: "grant_mandate", allocationId: budgetId, scope: "manager", maxPayment: amount(20), totalLimit: amount(50), expiresAt: new Date(Date.now() + 3_600_000).toISOString() });

  const [paid] = (await instruct(actor, `Pay ${payee.name} 20 USDC for website development`)).payments ?? [];
  assert.equal(paid?.outcome, "paid", JSON.stringify(paid));
  context.diagnostic(`Agent payment in the new workspace ${paid?.explorerUrl}`);
  const [waiting] = (await instruct(actor, `Pay ${payee.name} 30 USDC for website development`)).payments ?? [];
  assert.equal(waiting?.outcome, "needs_approval");
  const approved = await sign({ type: "approve_payment", paymentRequestId: waiting?.paymentRequestId });
  assert.equal(approved.settlement?.status, "confirmed");
  context.diagnostic(`Payment approved in the new workspace ${approved.transactionHash}`);
  assert.equal((await overview()).allocations[0]?.spentAmount, amount(50));
  // The main workspace knows nothing about any of this.
  const demo = success(await api<{ allocations: Array<{ name: string }> }>("/api/v1/treasury"));
  assert.ok(!demo.allocations.some((item) => item.name === "Website"));

  const { contractId } = await createReconciliationWorker(pool, loadConfig().sorobanRpcUrl, (await overview()).treasury.sorobanContractId).runOnce();
  assert.equal(contractId, (await overview()).treasury.sorobanContractId);
});
