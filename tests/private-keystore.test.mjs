// The device wrapping key (C3, sdk#49): created once per store, so secrets
// sealed by concurrent first uses (two calls, or two tabs) all stay readable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKeyStore, sealSecret, openSecret } from "../dist/private/keystore.js";

/** A store with only get/put, as a custom KeyStore may be: no putIfAbsent. */
function plainStore(map = new Map()) {
  return {
    async get(k) { await null; return map.get(k); },
    async put(k, v) { await null; map.set(k, v); },
    async delete(k) { map.delete(k); }, async clear() { map.clear(); },
  };
}

test("concurrent first use creates one wrapping key: every secret sealed at once still opens", async () => {
  // Regression: two callers that found no key each generated and stored one;
  // the secret sealed under the overwritten key could never be opened again.
  for (const store of [new MemoryKeyStore(), plainStore()]) {
    const names = ["db-key", "device-seed:GA", "device-seed:GB", "receipts:GA"];
    await Promise.all(names.map((n, i) => sealSecret(store, n, new Uint8Array(32).fill(i + 1))));
    for (const [i, n] of names.entries()) assert.deepEqual(await openSecret(store, n), new Uint8Array(32).fill(i + 1), n);
  }
});

test("two pages sharing one store agree on the wrapping key (putIfAbsent)", async () => {
  // Two MemoryKeyStore-like objects over one map stand in for two tabs over one IndexedDB.
  const map = new Map();
  const tab = () => ({ ...plainStore(map), async putIfAbsent(k, v) { await null; if (!map.has(k)) map.set(k, v); return map.get(k); } });
  const [a, b] = [tab(), tab()];
  await Promise.all([sealSecret(a, "x", Uint8Array.of(1)), sealSecret(b, "y", Uint8Array.of(2))]);
  assert.deepEqual(await openSecret(b, "x"), Uint8Array.of(1));
  assert.deepEqual(await openSecret(a, "y"), Uint8Array.of(2));
});

test("after the store is cleared, a new wrapping key is created and stored", async () => {
  const store = new MemoryKeyStore();
  await sealSecret(store, "a", Uint8Array.of(1));
  const first = await store.get("wrapping-key");
  await store.clear();
  await sealSecret(store, "b", Uint8Array.of(2));
  const second = await store.get("wrapping-key");
  assert.ok(second && second !== first);
  assert.equal(second.extractable, false);
  assert.deepEqual(await openSecret(store, "b"), Uint8Array.of(2));
});
