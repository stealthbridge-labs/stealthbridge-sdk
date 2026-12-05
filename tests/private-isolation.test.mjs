import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { PROVER_ISOLATION_HEADERS, proverEnvironment } from "../dist/private/index.js";

const saved = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
afterEach(() => {
  if (saved) Object.defineProperty(globalThis, "crossOriginIsolated", saved);
  else delete globalThis.crossOriginIsolated;
});
const isolated = (v) => Object.defineProperty(globalThis, "crossOriginIsolated", { value: v, configurable: true, writable: true });

test("the recommended header is Document-Isolation-Policy, never COOP/COEP (they break popup wallets)", () => {
  assert.deepEqual({ ...PROVER_ISOLATION_HEADERS }, { "Document-Isolation-Policy": "isolate-and-credentialless" });
  for (const name of Object.keys(PROVER_ISOLATION_HEADERS)) assert.doesNotMatch(name, /Cross-Origin-(Opener|Embedder)-Policy/i);
  assert.ok(Object.isFrozen(PROVER_ISOLATION_HEADERS));
});

test("without isolation upstream proves serially", () => {
  isolated(false);
  const env = proverEnvironment();
  assert.equal(env.crossOriginIsolated, false);
  assert.equal(env.expected, "serial");
});

test("isolated with shared memory and several cores: threaded, unless the app asks for one thread", () => {
  isolated(true);
  const env = proverEnvironment();
  assert.equal(env.sharedMemory, typeof SharedArrayBuffer === "function");
  assert.ok(env.cores >= 1);
  const expected = env.sharedMemory && env.cores > 1 ? "threaded" : "serial";
  assert.equal(env.expected, expected);
  assert.equal(proverEnvironment(false).expected, "serial");
  assert.equal(proverEnvironment(1).expected, "serial");
});
