// Anonymous relay tokens (sdk#73) against a server that really signs (RFC 9474):
// what is requested with the session, what is spent without it, and that no
// token is handed out twice or shows up in an error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { RSABSSA } from "@cloudflare/blindrsa-ts";
import { createRelayTokens, isPrivateError, MemoryKeyStore, RELAY_TOKEN_HEADER } from "../dist/private/index.js";
import { accountRelay } from "../dist/passkey/index.js";

const suite = RSABSSA.SHA384.PSS.Deterministic();
const keys = await crypto.subtle.generateKey({ name: "RSA-PSS", hash: "SHA-384", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
const hex = (b) => Buffer.from(b).toString("hex");
const KEY = { keyId: "a1b2c3d4e5f60718", algorithm: "RSABSSA-SHA384-PSS-Deterministic", n: hex(Buffer.from(jwk.n, "base64url")), e: "010001", maxBatch: 2 };

function server({ spendUntilUnix = Date.now() / 1000 + 3600 | 0, issue } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, credentials: init.credentials, body: init.body ?? "" });
    if (url === "/key") return Response.json({ ...KEY, spendUntilUnix });
    const { blinded } = JSON.parse(init.body);
    if (issue) return issue(blinded);
    return Response.json({ keyId: KEY.keyId, signatures: await Promise.all(blinded.map(async (b) => hex(await suite.blindSign(keys.privateKey, Buffer.from(b, "hex"))))) });
  };
  return { calls, fetch };
}
const make = (s, o = {}) => createRelayTokens({ keyUrl: "/key", issueUrl: "/issue", keyStore: new MemoryKeyStore(), target: 5, fetch: s.fetch, ...o });

test("a refill gets valid tokens the server has never seen, in batches, and only issuing uses the session", async () => {
  const s = server();
  const tokens = make(s);
  assert.deepEqual(await Promise.all([tokens.refill(), tokens.refill()]), [4, 4], "two refills share one request");
  assert.deepEqual(s.calls.map((c) => [c.url, c.credentials]), [["/key", "omit"], ["/issue", "same-origin"], ["/key", "omit"], ["/issue", "same-origin"]]);
  const seen = s.calls.map((c) => c.body).join();
  for (let i = 0; i < 4; i++) {
    const token = await tokens.take();
    const [version, keyId, nonce, signature] = token.split(".");
    assert.deepEqual([version, keyId, nonce.length, signature.length], ["v1", KEY.keyId, 64, 512]);
    const message = new Uint8Array(Buffer.concat([Buffer.from("stealthbridge-relay-token-v1\n"), Buffer.from(nonce, "hex")]));
    assert.equal(await suite.verify(keys.publicKey, new Uint8Array(Buffer.from(signature, "hex")), message), true);
    assert.ok(!seen.includes(nonce) && !seen.includes(signature), "the server saw part of a token while issuing");
  }
});

test("a token is handed out once, also to two clients on one device, and is sealed at rest", async () => {
  const keyStore = new MemoryKeyStore();
  const a = make(server(), { keyStore });
  await a.refill();
  const got = await Promise.all(Array.from({ length: 4 }, () => a.take()));
  assert.equal(new Set(got).size, 4);
  await assert.rejects(a.take(), (e) => isPrivateError(e, "RELAY_TOKENS_EMPTY"));
  await a.refill();
  const stored = inspect(await keyStore.get("secret:relay-tokens"), { depth: 8, maxArrayLength: null, maxStringLength: null });
  assert.ok(!stored.includes(KEY.keyId));
  assert.equal(await make(server(), { keyStore }).available(), 4, "kept on the device");
});

test("a refill doesn't tell the server how many tokens were spent", async () => {
  const s = server();
  const tokens = make(s);
  await tokens.refill();
  const before = s.calls.length;
  await tokens.take();
  assert.equal(await tokens.refill(), 3);
  assert.equal(s.calls.length, before, "no request right after a payment");
  await tokens.take();
  await tokens.refill();
  const sizes = s.calls.filter((c) => c.url === "/issue").map((c) => JSON.parse(c.body).blinded.length);
  assert.deepEqual([...new Set(sizes)], [2], "always a full batch");
});

test("expired tokens aren't used, and bad or refused signing is typed and leaks nothing", async () => {
  const old = make(server({ spendUntilUnix: Date.now() / 1000 - 5 | 0, issue: () => Response.json({ error: "RATE_LIMITED_TOKENS" }, { status: 429 }) }));
  await assert.rejects(old.refill(), (e) => isPrivateError(e, "RELAY_RATE_LIMITED"));
  for (const issue of [
    () => Response.json({ signatures: ["00".repeat(256), "11".repeat(256)] }),
    () => Response.json({ signatures: [] }),
    () => Response.json({ error: "RELAY_TOKENS_UNAVAILABLE" }, { status: 503 }),
    () => { throw new TypeError("offline"); },
  ]) {
    const tokens = make(server({ issue }));
    await assert.rejects(tokens.refill(), (e) => isPrivateError(e, "RELAY_UNAVAILABLE") && !/[0-9a-f]{64}/.test(inspect(e, { depth: 8 })));
    assert.equal(await tokens.available(), 0);
  }
});

test("spending sends the token without the session, and a spent one is replaced by the next", async () => {
  const tokens = make(server());
  await tokens.refill();
  const sent = [];
  const relay = (reply) => accountRelay("https://relay.test/oz", { tokens, fetch: async (_url, init) => {
    sent.push([init.credentials, init.headers[RELAY_TOKEN_HEADER]]);
    return reply();
  } })({ func: "AAAA", auth: ["AAAA"] });
  let first = true;
  const hash = "a".repeat(64);
  assert.deepEqual(await relay(() => {
    if (first) { first = false; return Response.json({ success: false, error: "TOKEN_SPENT" }, { status: 409 }); }
    return Response.json({ success: true, hash, status: "submitted", kind: "pool" }, { status: 202 });
  }), { hash, status: "submitted" });
  assert.equal(sent.length, 2);
  assert.ok(sent.every(([credentials, token]) => credentials === "omit" && token.startsWith("v1.")));
  assert.notEqual(sent[0][1], sent[1][1]);
  await assert.rejects(relay(() => Response.json({ success: false, error: "POOL_NOT_ALLOWED" }, { status: 403 })), (e) => isPrivateError(e, "RELAY_REFUSED") && !e.message.includes(sent[2][1]));
  assert.equal(sent.length, 3, "another refusal isn't retried");
});
