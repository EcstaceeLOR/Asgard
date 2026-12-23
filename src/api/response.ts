import type { ApiFailure, ApiMeta, ApiSuccess } from "../domain/types.js";

export function apiMeta(requestId: string, now = new Date()): ApiMeta {
  return { requestId, timestamp: now.toISOString() };
}

export function successResponse<T>(data: T, requestId: string): ApiSuccess<T> {
  return { data, meta: apiMeta(requestId) };
}

export function failureResponse(
  requestId: string,
  code: string,
  message: string,
  details?: unknown,
): ApiFailure {
  return {
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
    },
    meta: apiMeta(requestId),
  };
}
