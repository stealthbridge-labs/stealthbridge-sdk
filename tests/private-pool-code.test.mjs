// sdk#37: before the first proof the configured pools must run the code the
// privacy lock pins. Fixture: the real Testnet instance entry of StealthBridge's
// USDC pool (getLedgerEntries, captured 2026-12-16).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { checkPoolCode, instanceKey, instanceWasm, lockedPoolCode } from "../dist/private/pool-code.js";
import { isPrivateError } from "../dist/private/index.js";

const fx = JSON.parse(await readFile(new URL("./fixtures/usdc-pool-instance.testnet.json", import.meta.url), "utf8"));
const USDC = fx.pool;
const PINNED = "12f113fd0c65d9270b2b0d1f140228ceaa2534fa2f8da595336aa4db96848fa1";

const rpc = (entries, latestLedger = fx.latestLedger) => {
  const calls = [];
  const call = async (method, params) => { calls.push({ method, params }); return { latestLedger, entries }; };
  return { call, calls };
};

test("our ledger key and parser match the real Testnet entry", () => {
  assert.equal(instanceKey(USDC), fx.key);
  assert.equal(instanceWasm(fx.xdr), PINNED);
  assert.equal(lockedPoolCode()[USDC], PINNED);
  assert.equal(instanceWasm("AAAA"), null);
});

test("a pool running the locked code passes, in one batched call", async () => {
  const { call, calls } = rpc([{ key: fx.key, xdr: fx.xdr, liveUntilLedgerSeq: fx.liveUntilLedgerSeq }]);
  assert.deepEqual(await checkPoolCode(call, [USDC, USDC], lockedPoolCode()), [{ pool: USDC, state: "ok" }]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params.keys, [fx.key]);
});

test("different code is refused before anything is proved", async () => {
  const { call } = rpc([{ key: fx.key, xdr: fx.xdr, liveUntilLedgerSeq: fx.liveUntilLedgerSeq }]);
  await assert.rejects(checkPoolCode(call, [USDC], { [USDC]: "ab".repeat(32) }),
    (e) => isPrivateError(e, "POOL_CODE_MISMATCH") && /doesn't run the code/.test(e.message) && /Nothing was proved or sent/.test(e.message));
});

test("a missing instance, or a pool the lock doesn't know, is refused", async () => {
  await assert.rejects(checkPoolCode(rpc([]).call, [USDC], lockedPoolCode()), (e) => isPrivateError(e, "POOL_CODE_MISMATCH") && /isn't on the network/.test(e.message));
  const other = "CCVQ542UHTVJ7IMRH4A4X5IPPY5FTOHONQLFXBKRAOTSQBIIBW7RR3ZI".replace("CCVQ", "CDVQ");
  const { call, calls } = rpc([]);
  await assert.rejects(checkPoolCode(call, [other], lockedPoolCode()), (e) => isPrivateError(e, "POOL_CODE_MISMATCH") && /isn't in this SDK's privacy lock/.test(e.message));
  assert.equal(calls.length, 0, "no network call for an unknown pool");
});

test("an archived instance is a warning, not a refusal", async () => {
  for (const live of [0, fx.latestLedger - 1]) {
    const { call } = rpc([{ key: fx.key, xdr: fx.xdr, liveUntilLedgerSeq: live }]);
    assert.deepEqual(await checkPoolCode(call, [USDC], lockedPoolCode()), [{ pool: USDC, state: "archived" }]);
  }
});

test("the client checks before the first proof, caches it, and refuses a mismatch with nothing sent", async () => {
  const { createPrivateClient, MemoryKeyStore } = await import("../dist/private/index.js");
  const TESTNET = "Test SDF Network ; September 2015";
  let ledgerCalls = 0;
  const realFetch = globalThis.fetch;
  globalThis.window = new EventTarget();
  const make = (wasmXdr) => {
    globalThis.fetch = async (_url, init) => {
      const { method } = JSON.parse(init.body);
      if (method === "getLedgerEntries") { ledgerCalls++; return Response.json({ jsonrpc: "2.0", id: 1, result: { latestLedger: fx.latestLedger, entries: [{ key: fx.key, xdr: wasmXdr, liveUntilLedgerSeq: fx.liveUntilLedgerSeq }] } }); }
      return Response.json({ jsonrpc: "2.0", id: 1, result: { sequence: fx.latestLedger } });
    };
    return createPrivateClient({
      network: "testnet", rpcUrl: "http://rpc.test", networkPassphrase: TESTNET,
      deployment: { network: "testnet", kdf_domain: "t", pools: [{ poolContractId: USDC, tokenContractId: "CT", enabled: true, asset: { kind: "native" } }] },
      pools: { USDC }, circuitsBaseUrl: "/c/", circuitLock: {}, keyStore: new MemoryKeyStore(), loadUpstream: async () => { throw new Error("upstream must not load"); },
    });
  };
  try {
    const ok = make(fx.xdr);
    assert.deepEqual(await ok.poolCodeStatus(), [{ pool: USDC, state: "ok" }]);
    await ok.poolCodeStatus();
    assert.equal(ledgerCalls, 1, "cached per session");
    // A pool now running other code: flip one byte of the instance's WASM hash
    // (LedgerEntryData: type, ext, address type + 32, key type, durability, val type, exec type → hash at 60..91).
    const bytes = Buffer.from(fx.xdr, "base64");
    bytes[60] ^= 0xff;
    const bad = make(bytes.toString("base64"));
    await assert.rejects(bad.poolCodeStatus(), (e) => isPrivateError(e, "POOL_CODE_MISMATCH") && /doesn't run the code/.test(e.message));
  } finally { globalThis.fetch = realFetch; delete globalThis.window; }
});
