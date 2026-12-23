import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { URL } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { ApiError, isApiError } from "./errors.js";
import { failureResponse, successResponse } from "./response.js";
import type { TreasuryRepository } from "../db/repositories/treasury.js";
import type { PaymentRequestService } from "../services/payment-requests.js";
import type { SettlementService } from "../services/settlement.js";
import type { WorkflowService } from "../services/workflows.js";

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
  webOrigin?: string;
  readiness?: () => Promise<void>;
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

function parseAmount(body: Record<string, unknown>): bigint {
  const value = body.amount;
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new ApiError(400, "INVALID_INPUT", "amount must be a base-unit integer string");
  }
  try {
    return BigInt(value);
  } catch {
    throw new ApiError(400, "INVALID_INPUT", "amount is not a valid integer");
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

function actorId(request: IncomingMessage): string {
  const value = request.headers["x-user-id"];
  if (typeof value !== "string" || !value.trim()) {
    throw new ApiError(401, "UNAUTHENTICATED", "x-user-id is required for this mutation");
  }
  const normalized = value.trim();
  if (!UUID_PATTERN.test(normalized)) throw new ApiError(401, "UNAUTHENTICATED", "x-user-id must be a UUID");
  return normalized;
}

function routeId(pathname: string, suffix: "/approval" | "/settlement" | ""): string | null {
  const prefix = "/api/v1/payment-requests/";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return null;
  const id = pathname.slice(prefix.length, pathname.length - suffix.length);
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

export function createApiServer(dependencies: ApiServerDependencies): Server {
  return createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const requestId = request.headers["x-request-id"]?.toString() || randomUUID();
    const requestUrl = new URL(request.url || "/", "http://asgard.local");

    if (dependencies.webOrigin) {
      response.setHeader("access-control-allow-origin", dependencies.webOrigin);
      response.setHeader("vary", "Origin");
      response.setHeader("access-control-allow-headers", "content-type, authorization, x-request-id, x-user-id");
      response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    }

    try {
      if (request.method === "OPTIONS") {
        response.writeHead(204);
        response.end();
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/healthz") {
        sendJson(response, 200, successResponse({ status: "ok", service: "asgard-api" }, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/readyz") {
        if (!dependencies.readiness) {
          sendJson(response, 200, successResponse({ status: "ready", service: "asgard-api" }, requestId), requestId);
          return;
        }
        try {
          await dependencies.readiness();
          sendJson(response, 200, successResponse({ status: "ready", service: "asgard-api" }, requestId), requestId);
        } catch {
          sendJson(response, 503, failureResponse(requestId, "NOT_READY", "Database is not ready"), requestId);
        }
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/treasury") {
        const treasury = await dependencies.treasuryRepository.getOverview();
        sendJson(response, 200, successResponse(treasury, requestId), requestId);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/v1/session/challenge") {
        const body = await readJsonBody(request);
        const walletAddress = requiredString(body, "walletAddress");
        if (!STELLAR_PUBLIC_KEY_PATTERN.test(walletAddress)) {
          throw new ApiError(400, "INVALID_INPUT", "walletAddress must be a valid Stellar public key");
        }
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
        const walletAddress = requiredString(body, "walletAddress");
        const challengeId = requiredUuid(body, "challengeId");
        const signature = requiredString(body, "signature");
        if (!STELLAR_PUBLIC_KEY_PATTERN.test(walletAddress)) {
          throw new ApiError(400, "INVALID_INPUT", "walletAddress must be a valid Stellar public key");
        }
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) {
          throw new ApiError(400, "INVALID_INPUT", "signature must be a base64 Stellar message signature");
        }
        const message = await dependencies.treasuryRepository.getWalletChallenge(challengeId, walletAddress);
        if (!message) throw new ApiError(401, "UNAUTHENTICATED", "Wallet challenge is invalid, expired, or already used");
        let validSignature = false;
        try {
          const signatureBytes = Buffer.from(signature, "base64");
          validSignature = signatureBytes.length === 64
            && signatureBytes.toString("base64").replace(/=+$/, "") === signature.replace(/=+$/, "")
            && Keypair.fromPublicKey(walletAddress).verifyMessage(message, signatureBytes);
        } catch {
          validSignature = false;
        }
        if (!validSignature) throw new ApiError(401, "UNAUTHENTICATED", "Wallet message signature could not be verified");
        const consumedMessage = await dependencies.treasuryRepository.consumeWalletChallenge(challengeId, walletAddress);
        if (consumedMessage !== message) throw new ApiError(401, "UNAUTHENTICATED", "Wallet challenge is invalid, expired, or already used");
        const session = await dependencies.treasuryRepository.connectWallet(walletAddress);
        sendJson(response, 200, successResponse(session, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/allocations") {
        const allocations = await dependencies.treasuryRepository.listAllocations();
        sendJson(response, 200, successResponse(allocations, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/activity") {
        const activity = await dependencies.treasuryRepository.getActivity();
        sendJson(response, 200, successResponse(activity, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/approvals") {
        const approvals = await dependencies.workflowService.listApprovals(actorId(request));
        sendJson(response, 200, successResponse(approvals, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/reservations") {
        const status = requestUrl.searchParams.get("status") || undefined;
        const reservations = await dependencies.workflowService.listReservations(actorId(request), status);
        sendJson(response, 200, successResponse(reservations, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/audit") {
        const audit = await dependencies.workflowService.listAudit(actorId(request));
        sendJson(response, 200, successResponse(audit, requestId), requestId);
        return;
      }

      const allocationDetailsMatch = requestUrl.pathname.match(/^\/api\/v1\/allocations\/([0-9a-f-]{36})$/i);
      const allocationId = allocationDetailsMatch?.[1];
      if (request.method === "GET" && allocationId) {
        const details = await dependencies.treasuryRepository.getAllocationDetails(allocationId);
        sendJson(response, 200, successResponse(details, requestId), requestId);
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
    } catch (error) {
      const statusCode = isApiError(error) ? error.statusCode : 500;
      const code = isApiError(error) ? error.code : "INTERNAL_ERROR";
      const message = isApiError(error) ? error.message : "An unexpected error occurred";
      const details = isApiError(error) ? error.details : undefined;
      sendJson(response, statusCode, failureResponse(requestId, code, message, details), requestId);
    }
  });
}
