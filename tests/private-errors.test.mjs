import { test } from "node:test";
import assert from "node:assert/strict";
import { PrivateError, isPrivateError } from "../dist/private/index.js";

test("PrivateError carries a stable code and cause", () => {
  const cause = new Error("user closed popup");
  const error = new PrivateError("WALLET_REJECTED", "The wallet declined to sign.", { cause });
  assert.ok(error instanceof Error);
  assert.equal(error.name, "PrivateError");
  assert.equal(error.code, "WALLET_REJECTED");
  assert.equal(error.cause, cause);
  assert.ok(isPrivateError(error));
  assert.ok(isPrivateError(error, "WALLET_REJECTED"));
  assert.ok(!isPrivateError(error, "NETWORK"));
  assert.ok(!isPrivateError(new Error("x")));
});
