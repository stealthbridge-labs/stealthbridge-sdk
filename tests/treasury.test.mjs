// Treasury approvals: only current members count, every approval is verified,
// and "done" comes from the ledger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TREASURY_TESTNET as T, approveProposal, decodeProposal, encodeProposal, executeProposal, mergeProposals, proposalStatus, proposeChange, proposeDeposit, readTreasury } from "../dist/treasury/index.js";
import { XdrReader, XdrWriter, addr, bytes, decodeAuthEntry, encodeAuthEntry, encodeScVal, field, fromB64, i128, readInvokeEnvelope, sortedMap, struct, sym, toB64, u32, vec } from "../dist/passkey/xdr.js";
import { b64url } from "../dist/passkey/webauthn.js";
import { PERSONAL_PASSKEY_TESTNET as P } from "../dist/passkey/index.js";
import { encodeAccountAddress, strkeyPayload } from "../dist/wallet.js";

const enc = new TextEncoder();
const sha = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const SOURCE = "GAAACAQDAQCQMBYIBEFAWDANBYHRAEISCMKBKFQXDAMRUGY4DUPB7JZX";
const { pool, token } = P.pools[0];

async function passkey(idLength = 20) {
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const keyData = new Uint8Array([...new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey)), ...crypto.getRandomValues(new Uint8Array(idLength))]);
  return { kind: "passkey", keyData, assert: async (challenge) => {
    const clientDataJSON = enc.encode(JSON.stringify({ type: "webauthn.get", challenge: b64url(challenge) }));
    const authenticatorData = new Uint8Array(37).fill(5);
    const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.privateKey, new Uint8Array([...authenticatorData, ...(await sha(clientDataJSON))])));
    return { credentialId: keyData.subarray(65), authenticatorData, clientDataJSON, signature, userHandle: null, prf: null };
  } };
}
async function wallet() {
  const k = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const address = encodeAccountAddress(new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey)));
  return { kind: "wallet", signer: { address, signAuthEntry: async (x) => Buffer.from(await crypto.subtle.sign({ name: "Ed25519" }, k.privateKey, await sha(Buffer.from(x, "base64")))).toString("base64"), signTransaction: async (x) => x } };
}
const val = (m) => (m.kind === "wallet" ? vec([sym("Delegated"), addr(m.signer.address)]) : vec([sym("External"), addr(T.webauthnVerifier), bytes(m.keyData)]));

function chain(approvers, admins) {
  const c = { ledger: 1000, used: false, sent: [], approvers, admins, wasm: T.accountWasmHash };
  c.rpc = async (method, params) => {
    if (method === "getLatestLedger") return { sequence: c.ledger };
    if (method === "getLedgerEntries") {
      const r = new XdrReader(fromB64(params.keys[0]));
      if (r.u32() === 0) return { entries: [{ xdr: toB64(new XdrWriter().u32(0).u32(0).fixed(new Uint8Array(32), 32).i64(1n).i64(55n).bytes()) }] };
      if (new XdrReader(fromB64(params.keys[0]).slice(40)).u32() === 21) return { entries: c.used ? [{}] : [] };
      return { entries: [{ xdr: toB64(new XdrWriter().u32(6).u32(0).u32(1).fixed(strkeyPayload(T.testTreasury).bytes, 32).u32(20).u32(1).u32(19).u32(0).fixed(Buffer.from(c.wasm, "hex"), 32).bytes()) }] };
    }
    if (method === "sendTransaction") { c.sent.push(readInvokeEnvelope(fromB64(params.transaction))); c.used = true; return { status: "PENDING", hash: "a".repeat(64) }; }
    if (method === "getTransaction") return { status: "SUCCESS", ledger: 1001 };
    const env = readInvokeEnvelope(fromB64(params.transaction)), { fn, args } = env.func.call;
    const out = (v) => ({ latestLedger: c.ledger, results: [{ xdr: toB64(encodeScVal(v)) }] });
    if (fn === "team") { const t = args[0].value === 0 ? c.approvers : c.admins; return out(struct({ signers: vec(t.map(val)), threshold: u32(2) })); }
    if (fn === "profile") return out(struct({
      bindings: struct({ passkey_verifier: addr(T.webauthnVerifier), threshold_policy: addr(T.thresholdPolicy), spending_limit_policy: addr(T.spendingLimitPolicy), pool_wasm_hash: bytes(new Uint8Array(32)) }),
      period_ledgers: u32(17280), pools: vec([struct({ pool: addr(pool), token: addr(token) })]), pool_rules: sortedMap([[addr(pool), u32(0)]]),
      token_rules: sortedMap([[addr(token), u32(1)]]), admin_rule: u32(2), limits: sortedMap([[addr(token), struct({ per_payment: i128(500n), per_period: i128(1000n) })]]),
    }));
    const subs = fn === "transact" ? [{ fn: { kind: "contract", call: { contract: token, fn: "transfer", args: [addr(T.testTreasury), addr(pool), i128(c.amount ?? 100n)] } }, subs: [] }] : [];
    const entry = { credentials: { type: "address", address: T.testTreasury, nonce: 1n, expiration: 0, signature: { type: "void" } }, root: { fn: { kind: "contract", call: env.func.call }, subs } };
    return { latestLedger: c.ledger, minResourceFee: "100", transactionData: toB64(new Uint8Array(8)), results: [{ auth: [toB64(encodeAuthEntry(entry))] }] };
  };
  return c;
}
const call = { contract: pool, fn: "transact", args: [u32(1), u32(2), addr(T.testTreasury)] };
const code = (c) => (e) => e.code === c;

test("two members approve separately, the approvals merge, and the ledger decides it is done", async () => {
  // Credential ids of different lengths: the signer map must be in the host's order, not XDR order.
  const a = await passkey(64), b = await passkey(16), w = await wallet();
  const c = chain([a, b, w], [a, w]);
  const state = await readTreasury(c.rpc, T.testTreasury, SOURCE);
  assert.equal(state.approvers.signers.length, 3);
  const p = await proposeDeposit(c.rpc, state, call, SOURCE);
  const text = encodeProposal(p);
  const byA = await approveProposal(await decodeProposal(text, state), state, a);
  const byW = await approveProposal(await decodeProposal(text, state), state, w);
  await assert.rejects(executeProposal(c.rpc, byA, w.signer), code("APPROVALS_MISSING"));
  const all = await approveProposal(mergeProposals(await decodeProposal(encodeProposal(byA), state), await decodeProposal(encodeProposal(byW), state)), state, b);
  const s = await proposalStatus(c.rpc, all, state);
  assert.deepEqual([s.state, s.missing, s.summary.kind, s.summary.amount], ["ready", 0, "deposit", 100n]);
  await executeProposal(c.rpc, all, w.signer);
  const [own, ...others] = c.sent[0].auth.map((x) => decodeAuthEntry(x));
  assert.equal(others.length, 1);
  const signers = field(own.credentials.signature, "signers").value.map(([k]) => k);
  assert.equal(signers[0].value[0].value, "Delegated");
  assert.ok(Buffer.compare(signers[1].value[2].value, signers[2].value[2].value) < 0);
  assert.equal((await proposalStatus(c.rpc, all, state)).state, "done");
  await assert.rejects(executeProposal(c.rpc, all, w.signer), code("ALREADY_DONE"));
});

test("outsiders, removed members, forged approvals, altered calls and expired requests are refused", async () => {
  const a = await passkey(), b = await passkey(), w = await wallet(), outsider = await passkey();
  const c = chain([a, b, w], [a, w]);
  const state = await readTreasury(c.rpc, T.testTreasury, SOURCE);
  const p = await proposeDeposit(c.rpc, state, call, SOURCE);
  await assert.rejects(approveProposal(p, state, outsider), code("NOT_A_SIGNER"));
  await assert.rejects(approveProposal(p, state, { ...a, assert: b.assert }), code("PASSKEY_UNAVAILABLE"));

  const signed = await approveProposal(await approveProposal(p, state, a), state, b);
  const raw = JSON.parse(Buffer.from(encodeProposal(signed).slice(5), "base64url"));
  const text = (o) => "sbt1." + Buffer.from(JSON.stringify(o)).toString("base64url");
  await decodeProposal(text(raw), state);
  const [x, y] = raw.a;
  await assert.rejects(decodeProposal(text({ ...raw, a: [[x[0], y[1]]] }), state), code("INVALID_INPUT"));
  const other = JSON.parse(Buffer.from(encodeProposal(await proposeDeposit(c.rpc, state, { ...call, args: [u32(9), u32(2), addr(T.testTreasury)] }, SOURCE)).slice(5), "base64url"));
  await assert.rejects(decodeProposal(text({ ...raw, f: other.f }), state), code("INVALID_INPUT"));
  await assert.rejects(decodeProposal(text({ ...other, a: raw.a }), state), code("INVALID_INPUT"));

  // b is removed after approving: the approval stops counting and is left out.
  c.approvers = [a, w];
  await assert.rejects(executeProposal(c.rpc, signed, w.signer), code("APPROVALS_MISSING"));
  c.approvers = [a, b, w]; c.ledger = signed.expirationLedger;
  await assert.rejects(executeProposal(c.rpc, signed, w.signer), code("PROPOSAL_EXPIRED"));
  assert.equal(c.sent.length, 0);
});

test("limits, roles and other code are checked before anyone is asked", async () => {
  const a = await passkey(), b = await passkey(), w = await wallet();
  const c = chain([a, b], [a, w]);
  const state = await readTreasury(c.rpc, T.testTreasury, SOURCE);
  c.amount = 501n;
  await assert.rejects(proposeDeposit(c.rpc, state, call, SOURCE), code("INVALID_INPUT"));
  const change = await proposeChange(c.rpc, state, { action: "remove_member", role: "approver", signer: { kind: "passkey", keyData: b.keyData } }, SOURCE);
  await assert.rejects(approveProposal(change, state, b), code("NOT_A_SIGNER"));
  assert.equal((await proposalStatus(c.rpc, await approveProposal(change, state, a), state)).missing, 1);
  c.wasm = "0".repeat(64);
  await assert.rejects(readTreasury(c.rpc, T.testTreasury, SOURCE), code("ACCOUNT_MISMATCH"));
});
