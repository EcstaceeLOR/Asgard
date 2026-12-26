import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { URL } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { issueSessionToken, resolveActorId, resolveVisitor, type AuthOptions } from "./session.js";
import { ApiError, isApiError } from "./errors.js";
import { failureResponse, successResponse } from "./response.js";
import type { TreasuryRepository } from "../db/repositories/treasury.js";
import type { PaymentRequestService } from "../services/payment-requests.js";
import type { SettlementService } from "../services/settlement.js";
import type { WorkflowService } from "../services/workflows.js";
import type { AgentService } from "../services/agent.js";
import type { ManagerAction, ManagerActionService } from "../services/manager-actions.js";
import type { WorkspaceService } from "../services/workspaces.js";
import { StellarExecutionError } from "../stellar/types.js";

function sendJson(response: ServerResponse, statusCode: number, body: unknown, requestId: string): void {
  const payload = JSON.stringify(body, (_key, value: unknown) => (
    typeof value === "bigint" ? value.toString() : value
  ));
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-request-id": requestId,
  });
  response.end(payload);
}

export interface ApiServerDependencies {
  treasuryRepository: TreasuryRepository;
  paymentRequestService: PaymentRequestService;
  settlementService: SettlementService;
  workflowService: WorkflowService;
  agentService: AgentService;
  managerActionService: ManagerActionService;
  workspaceService: WorkspaceService;
  auth: AuthOptions;
  webOrigin?: string;
  healthCheck?: () => Promise<Record<string, string>>;
  /** Told about errors the caller only sees as "unexpected", so their cause is not lost. */
  onUnexpectedError?: (error: unknown, requestId: string) => void;
}

const MAX_BODY_BYTES = 1_048_576;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STELLAR_PUBLIC_KEY_PATTERN = /^G[A-Z2-7]{55}$/;

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds 1 MiB");
    chunks.push(buffer);
  }
  if (total === 0) throw new ApiError(400, "INVALID_INPUT", "A JSON request body is required");
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "INVALID_INPUT", "Request body must be valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiError(400, "INVALID_INPUT", "Request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new ApiError(400, "INVALID_INPUT", `${key} must be a non-empty string`);
  }
  return value.trim();
}

function nullableString(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  if (value === undefined || value === null) return null;
  return requiredString(body, key);
}

function requiredUuid(body: Record<string, unknown>, key: string): string {
  const value = requiredString(body, key);
  if (!UUID_PATTERN.test(value)) throw new ApiError(400, "INVALID_INPUT", `${key} must be a UUID`);
  return value;
}

function nullableUuid(body: Record<string, unknown>, key: string): string | null {
  const value = nullableString(body, key);
  if (value !== null && !UUID_PATTERN.test(value)) throw new ApiError(400, "INVALID_INPUT", `${key} must be a UUID`);
  return value;
}

function parseAmount(body: Record<string, unknown>, key = "amount"): bigint {
  const value = body[key];
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new ApiError(400, "INVALID_INPUT", `${key} must be a base-unit integer string`);
  }
  try {
    return BigInt(value);
  } catch {
    throw new ApiError(400, "INVALID_INPUT", `${key} is not a valid integer`);
  }
}

function parseExpiresAt(body: Record<string, unknown>): Date | null {
  const value = body.expiresAt;
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ApiError(400, "INVALID_INPUT", "expiresAt must be an ISO timestamp");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ApiError(400, "INVALID_INPUT", "expiresAt must be an ISO timestamp");
  return date;
}

function shortText(body: Record<string, unknown>, key: string, longest: number): string {
  const value = requiredString(body, key).trim();
  if (!value || value.length > longest) throw new ApiError(400, "INVALID_INPUT", `${key} must be 1 to ${longest} characters`);
  return value;
}

function stringList(body: Record<string, unknown>, key: string, most: number, pattern?: RegExp): string[] {
  const value = body[key];
  if (!Array.isArray(value) || value.length > most || !value.every((item): item is string => typeof item === "string" && (!pattern || pattern.test(item)))) {
    throw new ApiError(400, "INVALID_INPUT", `${key} must be a list of at most ${most} items`);
  }
  return [...new Set(value)];
}

function parseManagerAction(body: Record<string, unknown>): ManagerAction {
  if (body.type === "approve_payment") return { type: body.type, paymentRequestId: requiredUuid(body, "paymentRequestId") };
  if (body.type === "revoke_mandate") return { type: body.type, allocationId: requiredUuid(body, "allocationId") };
  if (body.type === "grant_mandate") {
    const expiresAt = parseExpiresAt(body);
    if (!expiresAt) throw new ApiError(400, "INVALID_INPUT", "expiresAt is required");
    if (body.scope !== "manager" && body.scope !== "members") throw new ApiError(400, "INVALID_INPUT", "scope must be manager or members");
    return {
      type: body.type, allocationId: requiredUuid(body, "allocationId"), scope: body.scope, expiresAt,
      maxPayment: parseAmount(body, "maxPayment"), totalLimit: parseAmount(body, "totalLimit"),
    };
  }
  if (body.type === "set_backup_amount") {
    const reason = requiredString(body, "reason");
    if (reason.length > 300) throw new ApiError(400, "INVALID_INPUT", "Keep the reason under 300 characters");
    return { type: body.type, allocationId: requiredUuid(body, "allocationId"), amount: parseAmount(body), reason };
  }
  if (body.type === "upgrade_contract") return { type: body.type };
  if (body.type === "add_money") {
    return { type: body.type, allocationId: requiredUuid(body, "allocationId"), amount: parseAmount(body) };
  }
  if (body.type === "remove_budget") return { type: body.type, allocationId: requiredUuid(body, "allocationId") };
  if (body.type === "set_payee") {
    return {
      type: body.type, name: shortText(body, "name", 60), address: requiredString(body, "address").trim(),
      allocationIds: stringList(body, "allocationIds", 20, UUID_PATTERN),
    };
  }
  if (body.type === "create_budget") {
    return {
      type: body.type, name: shortText(body, "name", 60), description: body.description ? shortText(body, "description", 160) : null,
      amount: parseAmount(body), backupAmount: parseAmount(body, "backupAmount"), maxPayment: parseAmount(body, "maxPayment"),
      categoryKeys: stringList(body, "categoryKeys", 10), recipientIds: stringList(body, "recipientIds", 20, UUID_PATTERN),
    };
  }
  throw new ApiError(400, "INVALID_INPUT", "type is not an action the manager can sign");
}

function verifyWalletSignature(walletAddress: string, message: string, signature: string): boolean {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return false;
  try {
    const bytes = Buffer.from(signature, "base64");
    return bytes.length === 64 && Keypair.fromPublicKey(walletAddress).verifyMessage(message, bytes);
  } catch {
    return false;
  }
}

function requiredWalletAddress(body: Record<string, unknown>): string {
  const walletAddress = requiredString(body, "walletAddress");
  if (!STELLAR_PUBLIC_KEY_PATTERN.test(walletAddress)) {
    throw new ApiError(400, "INVALID_INPUT", "walletAddress must be a valid Stellar public key");
  }
  return walletAddress;
}

function routeId(pathname: string, suffix: "/approval" | "/settlement" | ""): string | null {
  const prefix = "/api/v1/payment-requests/";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return null;
  const id = pathname.slice(prefix.length, pathname.length - suffix.length);
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

export function createApiServer(dependencies: ApiServerDependencies): Server {
  const actorId = (request: IncomingMessage): string => resolveActorId(request, dependencies.auth);
  /** Whose data a reader sees: their own organization's, or the demo's when they have not signed in. */
  const viewedOrganization = async (request: IncomingMessage): Promise<string> => {
    const visitor = resolveVisitor(request, dependencies.auth);
    return visitor === null
      ? dependencies.workspaceService.demoOrganization()
      : dependencies.workspaceService.organizationOf(visitor);
  };
  return createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const requestId = request.headers["x-request-id"]?.toString() || randomUUID();
    const requestUrl = new URL(request.url || "/", "http://asgard.local");

    if (dependencies.webOrigin) {
      response.setHeader("access-control-allow-origin", dependencies.webOrigin);
      response.setHeader("vary", "Origin");
      response.setHeader("access-control-allow-headers", "content-type, authorization, x-request-id");
      response.setHeader("access-control-allow-methods", "GET, POST, PATCH, OPTIONS");
    }

    try {
      if (request.method === "OPTIONS") {
        response.writeHead(204);
        response.end();
        return;
      }

      if (request.method === "GET" && (requestUrl.pathname === "/healthz" || requestUrl.pathname === "/readyz")) {
        try {
          const checks = await dependencies.healthCheck?.() ?? { database: "not_checked" };
          sendJson(response, 200, successResponse({ status: "ok", service: "asgard-api", ...checks }, requestId), requestId);
        } catch {
          sendJson(response, 503, failureResponse(requestId, "NOT_READY", "Asgard API dependencies are not ready"), requestId);
        }
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/treasury") {
        const treasury = await dependencies.treasuryRepository.getOverview(await viewedOrganization(request));
        sendJson(response, 200, successResponse(treasury, requestId), requestId);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/v1/session/challenge") {
        const walletAddress = requiredWalletAddress(await readJsonBody(request));
        const challengeId = randomUUID();
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
        const message = [
          "Asgard wallet verification",
          `Wallet: ${walletAddress}`,
          `Challenge: ${challengeId}`,
          `Expires: ${expiresAt.toISOString()}`,
          "Sign this message to prove control of the wallet. This does not authorize a payment.",
        ].join("\n");
        const challenge = await dependencies.treasuryRepository.createWalletChallenge(challengeId, walletAddress, message, expiresAt);
        sendJson(response, 200, successResponse(challenge, requestId), requestId);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/v1/session/connect") {
        const body = await readJsonBody(request);
        const walletAddress = requiredWalletAddress(body);
        const challengeId = requiredUuid(body, "challengeId");
        // Consumed before checking, so each challenge allows exactly one attempt.
        const message = await dependencies.treasuryRepository.consumeWalletChallenge(challengeId, walletAddress);
        if (!message) throw new ApiError(401, "UNAUTHENTICATED", "Wallet challenge is invalid, expired, or already used");
        if (!verifyWalletSignature(walletAddress, message, requiredString(body, "signature"))) {
          throw new ApiError(401, "UNAUTHENTICATED", "Wallet message signature could not be verified");
        }
        const walletName = nullableString(body, "walletName")?.slice(0, 48) ?? null;
        const session = await dependencies.treasuryRepository.connectWallet(walletAddress, walletName);
        const { token, expiresAt } = issueSessionToken(session.actorId, dependencies.auth.sessionSecret);
        sendJson(response, 200, successResponse({ ...session, token, expiresAt }, requestId), requestId);
        return;
      }

      if (request.method === "PATCH" && requestUrl.pathname === "/api/v1/organization") {
        const body = await readJsonBody(request);
        const name = requiredString(body, "name");
        const organization = await dependencies.treasuryRepository.renameOrganization(actorId(request), name);
        sendJson(response, 200, successResponse({ organization }, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/workspace") {
        sendJson(response, 200, successResponse(await dependencies.workspaceService.status(actorId(request)), requestId), requestId);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/v1/workspace") {
        const actor = actorId(request);
        const status = await dependencies.workspaceService.create(actor, shortText(await readJsonBody(request), "name", 64));
        sendJson(response, 202, successResponse(status, requestId), requestId);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/v1/workspace/test-money") {
        const added = await dependencies.workspaceService.addTestMoney(actorId(request));
        sendJson(response, 201, successResponse(added, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/allocations") {
        const allocations = await dependencies.treasuryRepository.listAllocations(await viewedOrganization(request));
        sendJson(response, 200, successResponse(allocations, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/payment-history") {
        const activity = await dependencies.treasuryRepository.getActivity(await viewedOrganization(request));
        sendJson(response, 200, successResponse(activity, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/approvals") {
        const approvals = await dependencies.workflowService.listApprovals(await viewedOrganization(request));
        sendJson(response, 200, successResponse(approvals, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/reservations") {
        const status = requestUrl.searchParams.get("status") || undefined;
        const reservations = await dependencies.workflowService.listReservations(await viewedOrganization(request), status);
        sendJson(response, 200, successResponse(reservations, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/audit") {
        const audit = await dependencies.workflowService.listAudit(await viewedOrganization(request));
        sendJson(response, 200, successResponse(audit, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/directory") {
        const organizationId = await viewedOrganization(request);
        const [directory, contract] = await Promise.all([
          dependencies.treasuryRepository.getDirectory(organizationId),
          // Payees and spending types still show when Stellar cannot be reached.
          dependencies.managerActionService.contractState(organizationId).catch(() => null),
        ]);
        sendJson(response, 200, successResponse({ ...directory, contract }, requestId), requestId);
        return;
      }

      const allocationDetailsMatch = requestUrl.pathname.match(/^\/api\/v1\/allocations\/([0-9a-f-]{36})$/i);
      const allocationId = allocationDetailsMatch?.[1];
      if (request.method === "GET" && allocationId) {
        const details = await dependencies.treasuryRepository.getAllocationDetails(await viewedOrganization(request), allocationId);
        sendJson(response, 200, successResponse(details, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/agent") {
        sendJson(response, 200, successResponse(await dependencies.agentService.status(await viewedOrganization(request)), requestId), requestId);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/v1/agent/instructions") {
        const actor = actorId(request);
        const body = await readJsonBody(request);
        if (!Array.isArray(body.messages) || !body.messages.every((item): item is string => typeof item === "string" && item.trim() !== "")) {
          throw new ApiError(400, "INVALID_INPUT", "messages must be a list of non-empty strings");
        }
        const { only } = body;
        if (only !== undefined && (!Array.isArray(only) || !only.every((item): item is string => typeof item === "string" && UUID_PATTERN.test(item)))) {
          throw new ApiError(400, "INVALID_INPUT", "only must be a list of payee IDs");
        }
        const reply = await dependencies.agentService.instruct(actor, requiredUuid(body, "instructionId"), body.messages, only ?? null);
        sendJson(response, 200, successResponse(reply, requestId), requestId);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/v1/wallet-actions") {
        const actor = actorId(request);
        const prepared = await dependencies.managerActionService.prepare(actor, parseManagerAction(await readJsonBody(request)));
        sendJson(response, 201, successResponse(prepared, requestId), requestId);
        return;
      }

      const walletActionId = requestUrl.pathname.match(/^\/api\/v1\/wallet-actions\/([0-9a-f-]{36})$/i)?.[1];
      if (request.method === "POST" && walletActionId) {
        const actor = actorId(request);
        const signedXdr = requiredString(await readJsonBody(request), "signedTransactionXdr");
        const result = await dependencies.managerActionService.submit(actor, walletActionId, signedXdr);
        sendJson(response, 200, successResponse(result, requestId), requestId);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/v1/payment-requests") {
        const body = await readJsonBody(request);
        const result = await dependencies.paymentRequestService.create(actorId(request), {
          requestKey: requiredString(body, "requestKey"),
          idempotencyKey: requiredString(body, "idempotencyKey"),
          treasuryId: requiredUuid(body, "treasuryId"),
          allocationId: nullableUuid(body, "allocationId"),
          recipientId: requiredUuid(body, "recipientId"),
          assetId: requiredUuid(body, "assetId"),
          amount: parseAmount(body),
          purpose: requiredString(body, "purpose"),
          categoryKey: requiredString(body, "categoryKey"),
          expiresAt: parseExpiresAt(body),
        });
        sendJson(response, result.idempotent ? 200 : 201, successResponse(result, requestId), requestId);
        return;
      }

      if (request.method === "GET") {
        const settlementPaymentRequestId = routeId(requestUrl.pathname, "/settlement");
        if (settlementPaymentRequestId) {
          const settlement = await dependencies.settlementService.get(actorId(request), settlementPaymentRequestId);
          sendJson(response, 200, successResponse({ settlement }, requestId), requestId);
          return;
        }
        const paymentRequestId = routeId(requestUrl.pathname, "");
        if (paymentRequestId) {
          const result = await dependencies.paymentRequestService.get(actorId(request), paymentRequestId);
          sendJson(response, 200, successResponse(result, requestId), requestId);
          return;
        }
      }

      if (request.method === "POST") {
        const reservationActionMatch = requestUrl.pathname.match(/^\/api\/v1\/reservations\/([0-9a-f-]{36})\/(cancel|expire)$/i);
        const reservationId = reservationActionMatch?.[1];
        const reservationAction = reservationActionMatch?.[2]?.toLowerCase();
        if (reservationId && (reservationAction === "cancel" || reservationAction === "expire")) {
          const reservation = await dependencies.workflowService.releaseReservation(actorId(request), reservationId, reservationAction);
          sendJson(response, 200, successResponse({ reservation }, requestId), requestId);
          return;
        }
        const settlementPaymentRequestId = routeId(requestUrl.pathname, "/settlement");
        if (settlementPaymentRequestId) {
          const body = await readJsonBody(request);
          const settlement = await dependencies.settlementService.execute(
            actorId(request),
            settlementPaymentRequestId,
            requiredString(body, "idempotencyKey"),
          );
          sendJson(response, settlement.idempotent ? 200 : 201, successResponse(settlement, requestId), requestId);
          return;
        }
        const paymentRequestId = routeId(requestUrl.pathname, "/approval");
        if (paymentRequestId) {
          const body = await readJsonBody(request);
          const decision = body.decision;
          if (decision !== "approved" && decision !== "rejected") {
            throw new ApiError(400, "INVALID_INPUT", "decision must be approved or rejected");
          }
          const reasonValue = body.reason;
          if (reasonValue !== undefined && reasonValue !== null && typeof reasonValue !== "string") {
            throw new ApiError(400, "INVALID_INPUT", "reason must be a string");
          }
          const result = await dependencies.paymentRequestService.decide(actorId(request), paymentRequestId, {
            idempotencyKey: requiredString(body, "idempotencyKey"),
            decision,
            reason: typeof reasonValue === "string" && reasonValue.trim() ? reasonValue.trim() : null,
          });
          sendJson(response, result.idempotent ? 200 : 201, successResponse(result, requestId), requestId);
          return;
        }
      }

      sendJson(response, 404, failureResponse(requestId, "NOT_FOUND", "The requested route does not exist"), requestId);
    } catch (reason) {
      const error = reason instanceof StellarExecutionError ? new ApiError(502, reason.code, reason.message) : reason;
      const statusCode = isApiError(error) ? error.statusCode : 500;
      const code = isApiError(error) ? error.code : "INTERNAL_ERROR";
      const message = isApiError(error) ? error.message : "An unexpected error occurred";
      const details = isApiError(error) ? error.details : undefined;
      if (!isApiError(error)) dependencies.onUnexpectedError?.(error, requestId);
      sendJson(response, statusCode, failureResponse(requestId, code, message, details), requestId);
    }
  });
}
