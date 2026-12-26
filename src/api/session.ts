import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { ApiError } from "./errors.js";

const SESSION_MS = 12 * 60 * 60 * 1000;
/** Changing this ends every open session. */
const TOKEN_VERSION = "2";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthOptions {
  sessionSecret: string;
  /** Accept a bare x-user-id header. For local development and tests only. */
  trustUserHeader: boolean;
}

function sign(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`${TOKEN_VERSION}.${payload}`).digest();
}

/** Issued only after a wallet has signed a one-time challenge. */
export function issueSessionToken(actorId: string, secret: string, now = Date.now()): { token: string; expiresAt: Date } {
  const expiresAt = now + SESSION_MS;
  const payload = `${actorId}.${expiresAt}`;
  return { token: `${payload}.${sign(payload, secret).toString("base64url")}`, expiresAt: new Date(expiresAt) };
}

export function verifySessionToken(token: string, secret: string, now = Date.now()): string | null {
  const [actorId, expiry, signature, ...rest] = token.split(".");
  if (!actorId || !expiry || !signature || rest.length > 0) return null;
  const expected = sign(`${actorId}.${expiry}`, secret);
  const received = Buffer.from(signature, "base64url");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  return Number(expiry) > now && UUID_PATTERN.test(actorId) ? actorId : null;
}

/** Null for a visitor who has not signed in. An ended session is still an error, never a visitor. */
export function resolveVisitor(request: IncomingMessage, auth: AuthOptions): string | null {
  const signedIn = request.headers.authorization !== undefined || (auth.trustUserHeader && request.headers["x-user-id"] !== undefined);
  return signedIn ? resolveActorId(request, auth) : null;
}

export function resolveActorId(request: IncomingMessage, auth: AuthOptions): string {
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Bearer ")) {
    const actorId = verifySessionToken(authorization.slice(7).trim(), auth.sessionSecret);
    if (!actorId) throw new ApiError(401, "SESSION_EXPIRED", "Your session has ended. Connect your wallet again.");
    return actorId;
  }
  const header = request.headers["x-user-id"];
  if (auth.trustUserHeader && typeof header === "string" && UUID_PATTERN.test(header.trim())) return header.trim();
  throw new ApiError(401, "UNAUTHENTICATED", "Connect your wallet to continue.");
}
