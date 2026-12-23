import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { URL } from "node:url";
import { isApiError } from "./errors.js";
import { failureResponse, successResponse } from "./response.js";
import type { TreasuryRepository } from "../db/repositories/treasury.js";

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
}

export function createApiServer(dependencies: ApiServerDependencies): Server {
  return createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const requestId = request.headers["x-request-id"]?.toString() || randomUUID();
    const requestUrl = new URL(request.url || "/", "http://asgard.local");

    try {
      if (request.method === "GET" && requestUrl.pathname === "/healthz") {
        sendJson(response, 200, successResponse({ status: "ok", service: "asgard-api" }, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/treasury") {
        const treasury = await dependencies.treasuryRepository.getOverview();
        sendJson(response, 200, successResponse(treasury, requestId), requestId);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/allocations") {
        const allocations = await dependencies.treasuryRepository.listAllocations();
        sendJson(response, 200, successResponse(allocations, requestId), requestId);
        return;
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
