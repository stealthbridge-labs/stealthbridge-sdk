import test from "node:test";
import assert from "node:assert/strict";
import { ANCHORS, anchorTransferStatus, createAnchorClient } from "../dist/anchor/index.js";
import { challengeProblem, encodePayment, transactionHash } from "../dist/anchor/transactions.js";
import { readAnchorToml } from "../dist/anchor/toml.js";
import { concat, fromB64, toB64, XdrWriter } from "../dist/passkey/xdr.js";
import { encodeAccountAddress, strkeyPayload } from "../dist/wallet.js";

const TESTNET = "Test SDF Network ; September 2015";
const HOME = "testanchor.stellar.org";
const XLM = { code: "XLM", issuer: null };
const enc = (s) => new TextEncoder().encode(s);

async function key() {
  const k = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey));
  return { address: encodeAccountAddress(raw), raw, sign: async (b) => new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, k.privateKey, b)) };
}
const [server, user, other] = [await key(), await key(), await key()];

/** An envelope's transaction with one signature by `by`. */
async function signed(tx, by) {
  return toB64(concat(new XdrWriter().u32(2).bytes(), tx, new XdrWriter().u32(1).fixed(by.raw.slice(28), 4).opaque(await by.sign(await transactionHash(tx, TESTNET))).bytes()));
}
async function challenge({ source = server, by = server, seq = 0n, client = user, home = HOME, web = HOME, from, to, opType = 10 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const w = new XdrWriter().u32(0).fixed(source.raw, 32).u32(200).i64(seq).u32(1).u64(BigInt(from ?? now - 5)).u64(BigInt(to ?? now + 900)).u32(0).u32(2);
  w.u32(1).u32(0).fixed(client.raw, 32).u32(opType).opaque(enc(`${home} auth`)).u32(1).opaque(enc("A".repeat(64)));
  w.u32(1).u32(0).fixed(server.raw, 32).u32(10).opaque(enc("web_auth_domain")).u32(1).opaque(enc(web));
  return signed(w.u32(0).bytes(), by);
}
const rules = () => ({ networkPassphrase: TESTNET, signingKey: server.address, homeDomain: HOME, webAuthDomain: HOME, account: user.address, now: Math.floor(Date.now() / 1000) });

test("only a safe SEP-10 challenge from this anchor for this account is signed", async () => {
  assert.equal(await challengeProblem(await challenge(), rules()), null);
  for (const [name, bad] of Object.entries({
    "could run": { seq: 5n }, "another key": { source: other }, "wrong signature": { by: other }, "another account": { client: other },
    "another home": { home: "evil.example" }, "another server": { web: "evil.example" }, expired: { from: 1, to: 2 }, "no limit": { from: 0, to: 0 }, "a payment": { opType: 1 },
  })) assert.equal(typeof await challengeProblem(await challenge(bad), rules()), "string", name);
  assert.equal(typeof await challengeProblem("AAAA", rules()), "string");
});

function world({ amountIn = "2", asset = "stellar:native", toml, submit = "ok", now = () => Date.now() } = {}) {
  const ledger = new Set(), calls = [], store = new Map();
  let status = "pending_user_transfer_start";
  const json = (v, s = 200) => new Response(JSON.stringify(v), { status: s });
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input)); calls.push(`${init.method ?? "GET"} ${url.pathname}`);
    if (url.pathname.endsWith("stellar.toml")) return new Response(toml ?? `NETWORK_PASSPHRASE = "${TESTNET}"\nSIGNING_KEY = "${server.address}"\nWEB_AUTH_ENDPOINT = "https://${HOME}/auth"\nTRANSFER_SERVER_SEP0024 = "https://${HOME}/sep24"\n[[CURRENCIES]]\ncode = "native"\n[DOCUMENTATION]\nSIGNING_KEY = "x"\n`);
    if (url.pathname === "/auth") return init.method === "POST" ? json({ token: "a.b.c" }) : json({ transaction: await challenge(), network_passphrase: TESTNET });
    if (url.pathname.endsWith("/interactive")) return json({ type: "interactive_customer_info_needed", url: "https://ui.example/x", id: "tx-1" });
    if (url.pathname.endsWith("/transaction")) return json({ transaction: { id: "tx-1", kind: "withdrawal", status, amount_in: amountIn, amount_in_asset: asset, withdraw_anchor_account: server.address, withdraw_memo: "42", withdraw_memo_type: "id" } });
    if (url.pathname === "/ledgers") return json({ _embedded: { records: [{ closed_at: new Date(now()).toISOString() }] } });
    if (url.pathname.startsWith("/accounts/")) return json({ sequence: "7" });
    if (url.pathname === "/transactions") {
      const tx = fromB64(new URLSearchParams(init.body).get("tx"));
      ledger.add(Buffer.from(await transactionHash(tx.slice(4, tx.length - 76), TESTNET)).toString("hex"));
      if (submit === "lost") throw new TypeError("connection lost");
      return json({});
    }
    if (url.pathname.startsWith("/transactions/")) return ledger.has(url.pathname.split("/")[2]) ? json({ successful: true }) : json({}, 404);
    throw new Error(`unexpected ${url}`);
  };
  const signer = { address: user.address, signAuthEntry: async () => "", signTransaction: async (xdr) => { const b = fromB64(xdr); return signed(b.slice(4, b.length - 4), user); } };
  const make = () => createAnchorClient({ anchor: ANCHORS.testAnchor, signer, networkPassphrase: TESTNET, horizonUrl: "https://horizon.example", fetch, journal: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  return { make, calls, ledger, signer, setStatus: (s) => { status = s; } };
}

test("a withdrawal is paid once, also when the answer is lost and the page reloads", async () => {
  const w = world({ submit: "lost" });
  const first = await w.make().pay("tx-1", XLM, "2");
  const second = await w.make().pay("tx-1", XLM, "2");
  assert.equal(second.txHash, first.txHash);
  assert.equal(w.ledger.size, 1);
  assert.equal(w.calls.filter((c) => c === "POST /transactions").length, 1);
});

test("two tabs can't pay the same withdrawal at once", async () => {
  const w = world();
  const tries = await Promise.allSettled([w.make().pay("tx-1", XLM, "2"), w.make().pay("tx-1", XLM, "2")]);
  assert.deepEqual(tries.map((t) => t.status), ["fulfilled", "rejected"]);
  assert.match(tries[1].reason.message, /still running/);
  assert.equal(w.ledger.size, 1);
});

test("the payment's time limit comes from Stellar's clock, not this device's", async () => {
  const ledgerTime = Date.UTC(2027, 0, 1);
  const w = world({ now: () => ledgerTime });
  let limit;
  const sign = w.signer.signTransaction;
  w.signer.signTransaction = (xdr) => { const b = fromB64(xdr); limit = Number(new DataView(b.buffer, b.byteOffset + 4 + 36 + 4 + 8 + 4 + 8, 8).getBigUint64(0)); return sign(xdr); };
  await w.make().pay("tx-1", XLM, "2");
  assert.equal(limit, ledgerTime / 1000 + 180);
});

test("a changed amount or currency isn't paid", async () => {
  for (const bad of [{ amountIn: "9" }, { asset: `stellar:USDC:${server.address}` }]) {
    const w = world(bad);
    await assert.rejects(w.make().pay("tx-1", XLM, "2"), { code: "ANCHOR_UNTRUSTED" });
    assert.equal(w.calls.includes("POST /transactions"), false);
  }
});

test("anchors that are off, or not on Testnet, are refused", async () => {
  const w = world({ toml: `NETWORK_PASSPHRASE = "Public Global Stellar Network ; September 2015"` });
  await assert.rejects(w.make().assets(), { code: "MAINNET_BLOCKED" });
  const base = { signer: w.signer, networkPassphrase: TESTNET, horizonUrl: "https://horizon.example" };
  assert.throws(() => createAnchorClient({ ...base, anchor: ANCHORS.moneyGram }), { code: "ANCHOR_UNAVAILABLE" });
  assert.throws(() => createAnchorClient({ ...base, anchor: ANCHORS.testAnchor, networkPassphrase: "Public Global Stellar Network ; September 2015" }), { code: "MAINNET_BLOCKED" });
  assert.deepEqual(Object.values(ANCHORS).filter((a) => a.enabled).map((a) => a.homeDomain), [HOME]);
});

test("only what may be stored is in the record, and unknown statuses never claim an end", async () => {
  const w = world();
  const s = await w.make().start("withdrawal", XLM, "2");
  assert.deepEqual(Object.keys(s.transfer).sort(), ["anchorDomain", "anchorTransactionId", "kind", "status"]);
  assert.equal(anchorTransferStatus("something_new"), "processing");
  assert.equal(anchorTransferStatus("completed"), "completed");
});

test("stellar.toml: comments, other tables and XLM", () => {
  const t = readAnchorToml(`SIGNING_KEY='G1' # note\n[[CURRENCIES]]\ncode="native"\n[[CURRENCIES]]\ncode = "USDC"\nissuer = "GI"\n[[PRINCIPALS]]\ncode = "no"`);
  assert.equal(t.signingKey, "G1");
  assert.deepEqual(t.currencies, [{ code: "XLM", issuer: null }, { code: "USDC", issuer: "GI" }]);
  assert.equal(strkeyPayload(server.address).kind, "G");
  assert.throws(() => encodePayment({ source: user.address, sequence: 1n, fee: 100, maxTime: 1, to: server.address, memo: { type: "text", value: "x".repeat(29) }, asset: XLM, units: 1n }));
});
