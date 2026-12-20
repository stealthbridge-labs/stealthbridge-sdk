// The hooks against a fake private client: calls wait their turn, success only
// after confirmation, typed errors, and nothing left on screen after disconnect.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { MemoryKeyStore, PrivateError } from "@stealthbridge/sdk/private";

const dom = new Window();
Object.assign(globalThis, { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true });
const { createElement, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PrivatePaymentsProvider, usePrivateBalance, usePrivateClient, useReceipts, useSendPrivately, useWallet } = await import("../dist/index.js");

assert.ok(MemoryKeyStore);
function fake() {
  let busy = false;
  const calls = [];
  const c = { calls, gate: null, fail: null, stages: ["preparing", "proving"] };
  const step = (name, result) => async (...args) => {
    assert.equal(busy, false, `${name} ran while another call was running`);
    busy = true; calls.push(name);
    try { await new Promise((r) => setImmediate(r)); return await result(...args); } finally { busy = false; }
  };
  return Object.assign(c, {
    connect: step("connect", async (id) => ({ walletId: id, address: "G1" })), disconnect: step("disconnect", async () => {}),
    sync: step("sync", async () => ({})), balances: step("balances", async () => ({ private: [{ asset: "XLM", amount: "7" }], public: [], syncedThroughLedger: 1 })),
    receipts: step("receipts", async () => [{ id: "r" }]), shield: step("shield", async () => ({ id: "s" })),
    sendPrivately: step("send", async (_to, _asset, _amount, o) => {
      for (const stage of c.stages) o.onProgress({ stage, elapsedMs: 0 });
      await c.gate;
      if (c.fail) throw c.fail;
      return { id: "paid", ledger: 9 };
    }),
  });
}
async function render(client) {
  const seen = {};
  const Probe = () => { Object.assign(seen, { wallet: useWallet(), balance: usePrivateBalance(), payment: useSendPrivately(), receipts: useReceipts(), run: usePrivateClient() }); return null; };
  const root = createRoot(dom.document.createElement("div"));
  await act(async () => root.render(createElement(PrivatePaymentsProvider, { client }, createElement(Probe))));
  return seen;
}
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); });

test("connect, read, send: one call at a time and success only once confirmed", async () => {
  const c = fake(); let made = 0;
  const s = await render(() => { made++; return c; });
  assert.equal(s.wallet.status, "idle"); assert.equal(made, 0, "the client is made when first needed");
  await act(async () => { await s.wallet.connect("varial"); }); await settle();
  assert.equal(s.wallet.wallet.address, "G1"); assert.equal(s.balance.balances.private[0].amount, "7"); assert.equal(s.receipts.receipts.length, 1);
  let open; c.gate = new Promise((r) => { open = r; });
  let paid;
  await act(async () => { paid = s.payment.send({ to: "sbz1:x", asset: "XLM", amount: "2" }); void s.balance.refresh(); });
  await settle();
  assert.equal(s.payment.status, "working"); assert.equal(s.payment.progress.stage, "proving"); assert.equal(s.payment.receipt, null);
  await act(async () => { open(); await paid; }); await settle();
  assert.equal(s.payment.status, "success"); assert.equal(s.payment.receipt.id, "paid"); assert.equal(made, 1);
  await act(async () => { assert.equal((await s.run((x) => x.shield("XLM", "1"))).id, "s"); }); await settle();
  await act(async () => { await s.wallet.disconnect(); });
  assert.equal(s.wallet.wallet, null); assert.equal(s.balance.balances, null); assert.deepEqual(s.receipts.receipts, []);
});

test("errors are typed, and say whether the payment may have been sent", async () => {
  const c = fake(); const s = await render(c);
  await act(async () => { await s.wallet.connect("varial"); }); await settle();
  c.fail = new PrivateError("INSUFFICIENT_BALANCE", "Not enough.");
  await act(async () => { assert.equal(await s.payment.send({ to: "x", asset: "XLM", amount: "9" }), null); }); await settle();
  assert.equal(s.payment.error.code, "INSUFFICIENT_BALANCE"); assert.equal(s.payment.error.mayHaveBeenSent, false);
  c.fail = new TypeError("socket closed"); c.stages = ["proving", "submitting"];
  await act(async () => { await s.payment.send({ to: "x", asset: "XLM", amount: "9" }); }); await settle();
  assert.equal(s.payment.error.code, "NETWORK"); assert.equal(s.payment.error.mayHaveBeenSent, true); assert.equal(s.payment.status, "error");
});

test("the send receipt belongs to one connection, even when reconnecting the same wallet", async () => {
  const c = fake();
  const s = await render(c);
  await act(async () => { await s.wallet.connect("varial"); });
  await settle();
  await act(async () => { await s.payment.send({ to: "x", asset: "EURC", amount: "1" }); });
  await settle();
  assert.equal(s.payment.receipt.id, "paid");
  await act(async () => { await s.wallet.disconnect(); });
  assert.equal(s.payment.status, "idle");
  assert.equal(s.payment.receipt, null);
  await act(async () => { await s.wallet.connect("varial"); });
  await settle();
  assert.equal(s.payment.receipt, null);
});

test("a wallet switch hides pending progress and late errors from an earlier send", async () => {
  const c = fake();
  const s = await render(c);
  await act(async () => { await s.wallet.connect("varial"); });
  await settle();
  let release, payment, switching;
  c.gate = new Promise((resolve) => { release = resolve; });
  c.fail = new PrivateError("NETWORK", "Offline");
  await act(async () => { payment = s.payment.send({ to: "x", asset: "USDC", amount: "1" }); });
  await settle();
  assert.equal(s.payment.progress.stage, "proving");
  await act(async () => { switching = s.wallet.connect("xbull"); });
  assert.equal(s.payment.progress, null);
  await act(async () => { release(); await payment; await switching; });
  await settle();
  assert.equal(s.wallet.wallet.walletId, "xbull");
  assert.equal(s.payment.status, "idle");
  assert.equal(s.payment.error, null);
});
