// Payouts: never pay twice, never trust a changed request, nothing secret sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDisclosure, createPayoutsClient, payPayout, readDisclosure } from "../dist/business/index.js";
import { PrivateError } from "../dist/private/index.js";
import { DISCLOSURE_KEYS, checkProofRequest, parsePaymentProof } from "../dist/private/disclosure.js";

const ORG = "9a1a395f-249c-4907-b657-d48df4b38d28", ID = "11111111-2222-4333-8444-555555555555";
const ME = "GC3YRVLB7IN7SNUYVWFUC6OD3QWJXCUZ4HOBNIPVGY7BZDVOYMDNX5TN", OTHER = "GAAACAQDAQCQMBYIBEFAWDANBYHRAEISCMKBKFQXDAMRUGY4DUPB7JZX";
const TO = `sbz1:${"ab".repeat(32)}:${"cd".repeat(64)}`, HASH = "e".repeat(64);
const code = (c) => (e) => e.code === c;

function setup(over = {}) {
  const row = { id: ID, batch_id: null, recipient: TO, asset: "EURC", amount: "125000000", reference: "inv 7", status: "approved", requested_by: OTHER,
    created_at_unix: 1800000000, expires_at_unix: 1800600000, decided_by: ME, decided_at_unix: 1800000100, tx_hash: null, ledger: null, failure: null, ...over };
  const env = { row, sends: 0, bodies: [], offline: false };
  const fetch = async (_url, init) => {
    if (init.body) {
      // Offline after the claim: the connection drops once the payment has gone out.
      if (env.offline && JSON.parse(init.body).action !== "claim") throw new TypeError("offline");
      const b = JSON.parse(init.body); env.bodies.push(init.body);
      if (b.action === "submitted") Object.assign(row, { status: "submitted", tx_hash: b.tx_hash });
    }
    return Response.json({ schema_version: 1, organization_id: ORG, ...(init.body ? {} : { your_role: "approver" }), items: [row] });
  };
  const store = new Map();
  env.journal = { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v), remove: (k) => store.delete(k) };
  env.store = store;
  env.payouts = createPayoutsClient({ fetch });
  env.client = { sendPrivately: async (_to, _asset, _amount, o) => { env.sends++; for (const s of env.stages ?? ["submitting", "awaiting-confirmation"]) o.onProgress({ stage: s, txHash: HASH }); if (env.fail) throw env.fail; return { txHash: HASH }; } };
  env.pay = async (extra = {}) => payPayout((await env.payouts.list(ORG)).payouts[0], { organizationId: ORG, payouts: env.payouts, client: env.client, account: ME, journal: env.journal, ...extra });
  return env;
}

test("an approved payout is paid once; a lost connection afterwards only records it", async () => {
  const e = setup(); e.offline = true;
  await assert.rejects(e.pay(), code("SERVICE"));
  e.offline = false;
  const done = await e.pay();
  assert.deepEqual([e.sends, done.receipt, done.payout.txHash, e.store.size], [1, null, HASH, 0]);
  await assert.rejects(e.pay(), code("ALREADY_DONE"));
  assert.equal(e.sends, 1);
  const recorded = e.bodies.map((b) => JSON.parse(b)).find((b) => b.action === "submitted");
  assert.deepEqual(Object.keys(recorded).sort(), ["action", "id", "organization_id", "tx_hash"]);
});

test("a crash while submitting stops a second payment until the user has checked", async () => {
  const e = setup(); e.stages = ["submitting"]; e.fail = new PrivateError("NETWORK", "gone");
  await assert.rejects(e.pay(), code("PAYOUT_UNCERTAIN"));
  await assert.rejects(e.pay(), code("PAYOUT_UNCERTAIN"));
  assert.equal(e.sends, 1);
  e.fail = null; e.stages = undefined;
  await e.pay({ checkedNotSent: true });
  assert.equal(e.sends, 2);
});

test("a refusal before submitting can simply be tried again", async () => {
  const e = setup(); e.stages = ["proving"]; e.fail = new PrivateError("WALLET_REJECTED", "no");
  await assert.rejects(e.pay(), code("WALLET_REJECTED"));
  e.fail = null; e.stages = undefined;
  await e.pay();
  assert.equal(e.sends, 2);
});

test("only the approver pays, and only what they were shown", async () => {
  await assert.rejects(setup({ decided_by: OTHER, requested_by: ME }).pay(), code("PAYOUT_NOT_PAYABLE"));
  await assert.rejects(setup({ status: "expired" }).pay(), code("PAYOUT_NOT_PAYABLE"));
  const e = setup(); const shown = (await e.payouts.list(ORG)).payouts[0];
  e.row.amount = "999000000";
  await assert.rejects(payPayout(shown, { organizationId: ORG, payouts: e.payouts, client: e.client, account: ME, journal: e.journal }), code("PAYOUT_NOT_PAYABLE"));
  assert.equal(e.sends, 0);
  e.row.surprise = true;
  await assert.rejects(e.payouts.list(ORG), code("SERVICE"));
});

test("a disclosure holds only the chosen payments, and a proof must use a pinned circuit and a known pool", async () => {
  const e = setup({ status: "sent", tx_hash: HASH, ledger: 9 });
  const [paid] = (await e.payouts.list(ORG)).payouts;
  const text = JSON.stringify(createDisclosure({ organization: "Acme", auditor: "Audit Ltd", purpose: "Q3", payouts: [paid] }));
  assert.equal(readDisclosure(text).records.length, 1);
  assert.ok(!text.includes("batchId"));
  assert.throws(() => createDisclosure({ organization: "Acme", auditor: "Audit Ltd", purpose: "Q3", payouts: [{ ...paid, status: "approved" }] }), code("INVALID_INPUT"));

  const receipt = (over = {}) => ({ v: 1, type: "stealthbridge-payment-proof", asset: "EURC", receipt: {
    circuit: { name: "selectiveDisclosure_1", nNotes: 1 }, context: { poolAddress: "CPOOL", authorityLabel: "Audit Ltd", purpose: "Q3", contextNonce: "0x1" },
    publicInputs: { noteCommitments: ["0xaa"], amounts: ["125000000"], nullifiers: ["0x1"], roots: ["0x2"] }, ...over } });
  assert.equal(parsePaymentProof(receipt(), { EURC: "CPOOL" }).vkHash, DISCLOSURE_KEYS.selectiveDisclosure_1);
  for (const bad of [receipt({ circuit: { name: "homemade_1", nNotes: 1 } }), receipt({ circuit: { name: "selectiveDisclosure_2", nNotes: 2 } }), { ...receipt(), asset: "USDC" }]) {
    assert.throws(() => parsePaymentProof(bad, { EURC: "CPOOL", USDC: "CUSDC" }), code("INVALID_INPUT"));
  }
  assert.match(checkProofRequest({ auditor: "Audit Ltd", purpose: "Q3" }).request, /^0x00[0-9a-f]{62}$/);
});
