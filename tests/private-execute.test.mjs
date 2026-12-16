// execute(): retries and error mapping against a fake upstream module that
// behaves like stellar-private-payments 0.5.0 (95f1e45): refusals throw, other
// failures before a confirmed step resolve as { status: "failed", hashes: [] },
// and progress arrives as window events.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createPrivateClient, MemoryKeyStore } from "../dist/private/index.js";

const TESTNET = "Test SDF Network ; September 2015";
const POOL = "CPOOL";
const EVENT = "stellar-private-payments:tx-progress";
const HASH = "a".repeat(64);

let realFetch;
beforeEach(() => {
  globalThis.window = new EventTarget();
  realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const { method } = JSON.parse(init.body);
    const result = method === "getTransaction" ? { status: "SUCCESS", ledger: 42, createdAt: "1700000000" } : { sequence: 42 };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  };
});
afterEach(() => { delete globalThis.window; globalThis.fetch = realFetch; });

const stage = (s) => window.dispatchEvent(new CustomEvent(EVENT, { detail: { stage: s } }));
const timedOut = (ms) => ({ status: "failed", hashes: [], message: `operation timed out after ${ms} ms` });

/** A fake upstream whose pool.deposit runs the given attempts in order. */
function fakeUpstream(attempts, mode = "serial") {
  const log = { deposits: 0, bgStarts: 0, bgStops: 0 };
  const pool = {
    async deposit() { const a = attempts[log.deposits++]; if (!a) throw new Error("unexpected extra attempt"); return a(); },
    free() {},
  };
  const account = { async derivePrivacyKeys() { return {}; }, async pool() { return pool; }, free() {} };
  const client = {
    async prepareProvers() {}, proverInfo: () => ({ mode, threads: mode === "threaded" ? 8 : 1 }),
    async account() { return account; }, async sync() {},
    async backgroundSync() { log.bgStarts++; }, stopBackgroundSync() { log.bgStops++; }, dispose() {},
  };
  const m = {
    default: async () => undefined, TX_PROGRESS_EVENT: EVENT,
    Storage: { open: async () => ({ close: async () => {} }) },
    Client: { new: async () => client },
  };
  return { m, log };
}

async function connected(attempts, mode) {
  const { m, log } = fakeUpstream(attempts, mode);
  const client = createPrivateClient({
    network: "testnet", rpcUrl: "http://rpc.test", networkPassphrase: TESTNET,
    deployment: { network: "testnet", kdf_domain: "tests", pools: [{ poolContractId: POOL, tokenContractId: "CTOKEN", enabled: true, asset: { kind: "native" } }] },
    pools: { XLM: POOL }, poolCode: false, circuitsBaseUrl: "/c/", circuitLock: {}, keyStore: new MemoryKeyStore(), loadUpstream: async () => m,
  });
  const refuse = async () => { throw new Error("not used"); };
  // No signMessage: the device-key path, so no wallet prompt in the test.
  await client.connectSigner("albedo", { address: "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR", signTransaction: refuse, signAuthEntry: refuse });
  return { client, log };
}

const ok = () => { stage("prove"); stage("sign"); stage("submit"); return { status: "ok", hashes: [HASH] }; };

test("a worker timeout before proving is retried once and the payment completes", async () => {
  const { client, log } = await connected([() => timedOut(1000), ok]);
  const receipt = await client.shield("XLM", "1");
  assert.equal(receipt.txHash, HASH);
  assert.equal(log.deposits, 2);
  // Background sync paused for the operation and resumed afterwards.
  assert.ok(log.bgStops >= 1);
  assert.equal(log.bgStarts, 2);
});

test("a 30 s proving timeout on the serial prover is not retried and says nothing was sent", async () => {
  const { client, log } = await connected([() => { stage("prove"); return timedOut(30000); }]);
  await assert.rejects(client.shield("XLM", "1"), (e) => e.code === "PROOF_FAILED" && /30 seconds/.test(e.message) && /nothing was sent/.test(e.message));
  assert.equal(log.deposits, 1);
});

test("a proving timeout on the threaded prover is retried (upstream falls back to serial)", async () => {
  const { client, log } = await connected([() => { stage("prove"); return timedOut(30000); }, ok], "threaded");
  assert.equal((await client.shield("XLM", "1")).txHash, HASH);
  assert.equal(log.deposits, 2);
});

test("a timeout after the wallet was asked to sign is never retried", async () => {
  const { client, log } = await connected([() => { stage("prove"); stage("sign"); return timedOut(1000); }], "threaded");
  await assert.rejects(client.shield("XLM", "1"), (e) => e.code !== "PROOF_FAILED" && !/nothing was sent/.test(e.message));
  assert.equal(log.deposits, 1);
});

test("a second timeout fails with PROOF_FAILED instead of retrying forever", async () => {
  const { client, log } = await connected([() => timedOut(1000), () => timedOut(1000)]);
  await assert.rejects(client.shield("XLM", "1"), (e) => e.code === "PROOF_FAILED" && /too busy/.test(e.message));
  assert.equal(log.deposits, 2);
});

test("a wallet rejection resolved as a failed result maps to WALLET_REJECTED", async () => {
  const { client } = await connected([() => { stage("prove"); stage("sign"); return { status: "failed", hashes: [], message: "user rejected", code: -4 }; }]);
  await assert.rejects(client.shield("XLM", "1"), (e) => e.code === "WALLET_REJECTED");
});

test("other failed results stay POOL_REFUSED with upstream's message", async () => {
  const { client } = await connected([() => ({ status: "failed", hashes: [], message: "simulation failed: Error(Contract, #7)" })]);
  await assert.rejects(client.shield("XLM", "1"), (e) => e.code === "POOL_REFUSED" && /Contract, #7/.test(e.message));
});
