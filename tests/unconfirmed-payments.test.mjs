// A payment whose result this device didn't see must never be paid twice, a
// backup must never replace a key that may hold money, and a wallet that fails
// once must not open another balance.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createPrivateClient, MemoryKeyStore } from "../dist/private/index.js";
import { signedEnvelope } from "./helpers/signed-envelope.mjs";

const PASSPHRASE = "Test SDF Network ; September 2015", POOL = "CPOOL", EVENT = "stellar-private-payments:tx-progress";
const USER = "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR";
const TO = `sbz1:${"ab".repeat(32)}:${"cd".repeat(32)}`;
let realFetch, chain, seq;

beforeEach(() => {
  seq = 0;
  chain = { down: false, landed: new Map(), time: 1000 };
  globalThis.window = new EventTarget();
  realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    if (chain.down) throw new TypeError("offline");
    const { method, params } = JSON.parse(init.body);
    const status = chain.landed.get(params?.hash);
    const result = method !== "getTransaction" ? { sequence: 42 }
      : status ? { status, ledger: 42, createdAt: "1700000000" } : { status: "NOT_FOUND", latestLedgerCloseTime: String(chain.time) };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  };
});
afterEach(() => { delete globalThis.window; globalThis.fetch = realFetch; });
const stage = (s, current = 1, total = 1) => window.dispatchEvent(new CustomEvent(EVENT, { detail: { stage: s, current, total } }));

function client({ store = new MemoryKeyStore(), notes = [] } = {}) {
  const log = { sent: 0 };
  let steps = 1;
  const m = {
    default: async () => undefined, TX_PROGRESS_EVENT: EVENT, Storage: { open: async () => ({ close: async () => {} }) },
    Client: { new: async () => ({
      async prepareProvers() {}, proverInfo: () => ({ mode: "serial", threads: 1 }), async sync() {}, async backgroundSync() {}, stopBackgroundSync() {}, dispose() {},
      async account(_o, signer) {
        const pay = async () => {
          for (let i = 1; i <= steps; i++) {
            stage("prove", i, steps); stage("sign", i, steps);
            await signer.signTransaction("AAAA");
            stage("submit", i, steps); log.sent++;
            if (log.onSubmit) await log.onSubmit(i);
          }
          return { status: "ok", hashes: [] };
        };
        return { async derivePrivacyKeys() { return {}; }, free() {},
          async pool() { return { transferToKeys: pay, deposit: pay, withdraw: pay, notes: async () => notes, balance: async () => 0n, free() {} }; } };
      },
    }) },
  };
  const c = createPrivateClient({ network: "testnet", rpcUrl: "http://rpc.test", networkPassphrase: PASSPHRASE,
    deployment: { network: "testnet", kdf_domain: "tests", pools: [{ poolContractId: POOL, tokenContractId: "CTOKEN", enabled: true, asset: { kind: "native" } }] },
    pools: { XLM: POOL }, poolCode: false, circuitsBaseUrl: "/c/", circuitLock: {}, keyStore: store, loadUpstream: async () => m });
  const signer = { address: USER, signTransaction: async () => signedEnvelope(++seq), signAuthEntry: async () => { throw new Error("no"); } };
  return { c, log, signer, store, steps: (n) => { steps = n; }, connect: (more = {}) => c.connectSigner("albedo", { ...signer, ...more }) };
}
const lost = async () => { chain.down = true; throw new Error("network error"); };
const send = (c, amount = "1") => c.sendPrivately(TO, "XLM", amount, { signal: AbortSignal.timeout(300) });

/** Sends 1 XLM and loses the connection after submission; returns the hash. */
async function lose(w) {
  w.log.onSubmit = lost;
  const e = await send(w.c).then(() => assert.fail("expected an error"), (x) => x);
  assert.equal(e.code, "PAYMENT_UNCONFIRMED");
  assert.equal(e.started, true);
  assert.match(e.txHash, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(e.message, /nothing was sent/i);
  w.log.onSubmit = undefined; chain.down = false;
  return e.txHash;
}

test("after a lost connection a repeat isn't sent while the first is unknown, also after a reload", async () => {
  const w = client(); await w.connect();
  const hash = await lose(w);
  await assert.rejects(send(w.c), (e) => e.code === "PAYMENT_UNCONFIRMED" && e.started === false && e.txHash === hash);
  const again = client({ store: w.store }); await again.connect();
  await assert.rejects(send(again.c, "7"), (e) => e.code === "PAYMENT_UNCONFIRMED" && e.txHash === hash);
  assert.equal(w.log.sent + again.log.sent, 1);
});

test("when the first did go through, the repeat is refused once and the receipt is there", async () => {
  const w = client(); await w.connect();
  const hash = await lose(w);
  chain.landed.set(hash, "SUCCESS");
  await assert.rejects(send(w.c), { code: "ALREADY_DONE" });
  assert.equal(w.log.sent, 1);
  const check = await w.c.checkPayment(hash);
  assert.equal(check.state, "confirmed");
  assert.equal(check.receipt.amount, "1");
  assert.equal((await w.c.receipts()).length, 1);
});

test("it may be paid again only after the network went five minutes of ledger time without it, or it failed", async () => {
  const w = client(); await w.connect();
  const hash = await lose(w);
  assert.equal((await w.c.checkPayment(hash)).state, "waiting");
  chain.time += 299;
  assert.equal((await w.c.checkPayment(hash)).state, "waiting");
  chain.time += 1;
  assert.equal((await w.c.checkPayment(hash)).state, "not-found");
  const second = await lose(w);
  chain.landed.set(second, "FAILED");
  assert.equal((await w.c.checkPayment(second)).state, "failed");
});

test("missed polls don't fail a payment that Stellar confirms", async () => {
  const w = client(); await w.connect();
  let polls = 0; const answer = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (JSON.parse(i.body).method === "getTransaction" && ++polls < 2) throw new TypeError("blip"); return answer(u, i); };
  w.log.onSubmit = async () => { throw new Error("confirm failed"); };
  const all = { get: () => "SUCCESS" }; chain.landed = all;
  assert.equal((await w.c.sendPrivately(TO, "XLM", "1")).kind, "private-send");
});

test("a preparing step that went through is not reported as the payment", async () => {
  const w = client(); w.steps(2); await w.connect();
  chain.landed = { get: () => "SUCCESS" };
  w.log.onSubmit = async () => { throw new Error("proof failed on step 2: witness"); };
  await assert.rejects(w.c.sendPrivately(TO, "XLM", "1"), (e) => e.code === "PROOF_FAILED");
  assert.equal((await w.c.receipts()).length, 0);
});

test("a backup can't replace another key that holds money and isn't backed up", async () => {
  const old = client(); await old.connect();
  const file = await old.c.backupKeys("a long enough passphrase");
  const note = { id: "n1", amount: 5n, spent: false, createdAtLedger: 7 };
  const used = client({ notes: [note] }); await used.connect();
  await assert.rejects(used.c.restoreKeys(file, "a long enough passphrase"), { code: "BACKUP_REQUIRED" });
  await used.c.backupKeys("a long enough passphrase");
  await used.c.restoreKeys(file, "a long enough passphrase");
  const empty = client(); await empty.connect();
  await empty.c.restoreKeys(file, "a long enough passphrase");
});

test("a wallet that fails once doesn't get other keys; one that can't sign messages does", async () => {
  const w = client();
  await assert.rejects(w.connect({ signMessage: async () => { throw new Error("popup crashed"); } }), { code: "WALLET_FAILED" });
  const caps = await w.connect({ signMessage: async () => { throw { code: -3, message: "does not support signMessage" }; } });
  assert.equal(caps.keySource, "device-key");
});
