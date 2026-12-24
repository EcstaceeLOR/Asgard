import test from "node:test";
import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { issueSessionToken, resolveActorId, verifySessionToken } from "../src/api/session.js";

const actor = "00000000-0000-4000-8000-000000000032";
const request = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;

test("session tokens are accepted only when intact, unexpired and signed with our secret", () => {
  const { token } = issueSessionToken(actor, "secret", 1_000);
  assert.equal(verifySessionToken(token, "secret", 2_000), actor);
  assert.equal(verifySessionToken(token, "other", 2_000), null);
  assert.equal(verifySessionToken(token, "secret", 1_000 + 13 * 60 * 60 * 1000), null);
  assert.equal(verifySessionToken(token.replace("032", "030"), "secret", 2_000), null);
  assert.equal(verifySessionToken("not-a-token", "secret"), null);
});

test("a bare user ID is refused in production", () => {
  assert.throws(() => resolveActorId(request({ "x-user-id": actor }), { sessionSecret: "s", trustUserHeader: false }), /Connect your wallet/);
  assert.equal(resolveActorId(request({ "x-user-id": actor }), { sessionSecret: "s", trustUserHeader: true }), actor);
});
