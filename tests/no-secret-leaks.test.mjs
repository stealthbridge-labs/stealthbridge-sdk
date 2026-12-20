// No secret in any output (C3, sdk#49). Drives the main flows with known
// secret values through fakes: connect (SEP-53 wallet, wallet without SEP-53,
// failing and lying wallets, a failing upstream), shield, backup, restore
// (right, wrong, tampered, other network), and the passkey create, open,
// backup and restore flows. Then scans everything the SDK put out: thrown
// errors with their whole cause chain, console output, progress events,
// network requests, values returned to the app and plain values stored on the
// device. A secret must not appear raw or as hex, base64, base64url or a
// Stellar S… seed, or as a list of byte values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { createPrivateClient, MemoryKeyStore, keyDerivationMessage } from "../dist/private/index.js";
import { openSecret } from "../dist/private/keystore.js";
import { deviceIdentity } from "../dist/private/device-key.js";
import { decryptBackup, backupKeyBytesV2 } from "../dist/private/backup.js";
import {
  PERSONAL_PASSKEY_TESTNET as P, createPasskeyAccount, openPasskeyAccount, backupPasskeyKeys, restorePasskeyBackup, shieldedSeedFromPrf, prfSalt,
} from "../dist/passkey/index.js";
import { FakeAuthenticator } from "./helpers/fake-webauthn.mjs";
import { signedEnvelope } from "./helpers/signed-envelope.mjs";

const TESTNET = "Test SDF Network ; September 2015";
const KDF = "tests";
const POOL = "CPOOL";
const HASH = "e".repeat(64);
const PASS = "leak-test passphrase: Zebra-Quokka-1729";
const WRONG = "leak-test wrong passphrase: Narwhal-42";

// ------------------------------------------------------------- the sinks

const out = { errors: [], console: [], progress: [], network: [], returned: [], stored: [] };

/** Run with console and fetch captured; a thrown error is recorded and returned. */
async function capture(fn) {
  const saved = {}; const realFetch = globalThis.fetch;
  for (const k of ["log", "info", "warn", "error", "debug", "trace"]) {
    saved[k] = console[k];
    console[k] = (...args) => out.console.push(args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: 8 }))).join(" "));
  }
  globalThis.window = new EventTarget();
  globalThis.fetch = async (url, init) => {
    out.network.push(`${url} ${init?.body ?? ""}`);
    const { method } = JSON.parse(init?.body ?? "{}");
    const result = method === "getTransaction" ? { status: "SUCCESS", ledger: 42, createdAt: "1700000000" } : { sequence: 42, latestLedger: 42 };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  };
  try { const r = await fn(); out.returned.push(r); return r; }
  catch (e) { out.errors.push(e); return e; }
  finally { Object.assign(console, saved); globalThis.fetch = realFetch; delete globalThis.window; }
}

/** A KeyStore that records every plain value put into it (sealed secrets and the CryptoKey excepted). */
class WatchedStore extends MemoryKeyStore {
  async put(key, value) {
    if (!key.startsWith("secret:") && !(value instanceof CryptoKey)) out.stored.push(`${key} ${inspect(value, { depth: 8 })}`);
    if (key.startsWith("secret:")) out.stored.push(`${key} ${Buffer.from(value.ciphertext).toString("base64")}`);
    return super.put(key, value);
  }
}

/** Everything an error carries: message, stack, own properties, the whole cause chain. */
function errorText(e, seen = new Set()) {
  if (e === null || e === undefined || seen.has(e)) return "";
  seen.add(e);
  if (typeof e !== "object") return String(e);
  return [String(e.message ?? ""), String(e.stack ?? ""), inspect(e, { depth: 8, showHidden: true }), errorText(e.cause, seen)].join("\n");
}

// --------------------------------------------------------- fake upstream

/** Behaves like stellar-private-payments 0.5.0 where it touches keys: asks for the key-derivation signature, opens storage with the key provider. */
function fakeUpstream({ deriveFails = false } = {}) {
  const account = (opts, signer) => ({
    async derivePrivacyKeys() {
      if (deriveFails) throw new Error("upstream: key derivation failed");
      await signer.signMessage(keyDerivationMessage(KDF, TESTNET));
      return { notePublicKey: "aa".repeat(32), encryptionPublicKey: "bb".repeat(32) };
    },
    async privacyKeys() { return { notePublicKey: "aa".repeat(32), encryptionPublicKey: "bb".repeat(32) }; },
    async pool() { return { async deposit() { return { status: "ok", hashes: [HASH] }; }, async balance() { return 0n; }, async tokenDecimals() { return 7; }, free() {} }; },
    async isRegistered() { return true; },
    free() {},
  });
  const client = {
    async prepareProvers() {}, proverInfo: () => ({ mode: "serial", threads: 1 }),
    async account(o, s) { return account(o, s); }, async sync() {}, async backgroundSync() {}, stopBackgroundSync() {}, dispose() {},
  };
  return {
    default: async () => undefined, TX_PROGRESS_EVENT: "spp:tx",
    Storage: { open: async ({ keyProvider }) => { await keyProvider("spp.encrypted.db", "create"); return { close: async () => {} }; } },
    Client: { new: async () => client },
  };
}

function privateClient(store, m = fakeUpstream(), network = TESTNET) {
  return createPrivateClient({
    network: "testnet", rpcUrl: "http://rpc.test", networkPassphrase: network,
    deployment: { network: "testnet", kdf_domain: KDF, pools: [{ poolContractId: POOL, tokenContractId: "CTOKEN", enabled: true, asset: { kind: "native" } }] },
    pools: { XLM: POOL }, poolCode: false, circuitsBaseUrl: "/c/", circuitLock: {}, keyStore: store, loadUpstream: async () => m,
  });
}

const refuse = async () => { throw new Error("not used here"); };
const seedOf = async (label) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(label)));

// ------------------------------------------------------------- encodings

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function crc16(bytes) {
  let crc = 0;
  for (const b of bytes) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  return crc;
}
/** Stellar secret seed strkey (S…), to catch a seed printed as a Stellar secret. */
function strkeySeed(seed) {
  const raw = Uint8Array.of(18 << 3, ...seed);
  const c = crc16(raw);
  const all = Uint8Array.of(...raw, c & 0xff, c >> 8);
  let bits = 0, value = 0, s = "";
  for (const b of all) { value = (value << 8) | b; bits += 8; while (bits >= 5) { s += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) s += B32[(value << (5 - bits)) & 31];
  return s;
}

function encodings(secret) {
  if (typeof secret === "string") return [secret, Buffer.from(secret).toString("base64").replace(/=+$/, ""), Buffer.from(secret).toString("hex")];
  const b = Buffer.from(secret);
  const list = [b.toString("hex"), b.toString("hex").toUpperCase(), b.toString("base64").replace(/=+$/, ""), b.toString("base64url")];
  if (b.length === 32) list.push(strkeySeed(b));
  // A byte array printed as numbers (console.log, inspect, JSON of Array.from): matched against whitespace-free text.
  list.push([...b].join(","));
  return list;
}

// ------------------------------------------------------------------ flows

test("no secret appears in errors, console, progress, network, returned values or plain storage", async () => {
  const secrets = {};

  // 1. SEP-53 wallet: connect, shield, backup, failing restores, restore.
  const walletSeed = await seedOf("leak-test SEP-53 wallet seed");
  const wallet = await deviceIdentity(walletSeed);
  secrets["wallet seed"] = walletSeed;
  secrets["wallet SEP-53 signature"] = Buffer.from(await wallet.signMessage(keyDerivationMessage(KDF, TESTNET)), "base64");
  const store1 = new WatchedStore();
  const c1 = privateClient(store1);
  const signer = { address: wallet.address, signTransaction: async () => signedEnvelope(), signAuthEntry: refuse, signMessage: (m) => wallet.signMessage(m) };
  await capture(() => c1.connectSigner("varial", signer));
  await capture(() => c1.shield("XLM", "1", { onProgress: (e) => out.progress.push(inspect(e)) }));
  const blob1 = await capture(() => c1.backupKeys(PASS));
  const text1 = await blob1.text();
  await capture(() => c1.restoreKeys(new Blob([text1]), WRONG));
  const tampered = JSON.parse(text1); tampered.ciphertext = Buffer.from(tampered.ciphertext, "base64").reverse().toString("base64");
  await capture(() => c1.restoreKeys(new Blob([JSON.stringify(tampered)]), PASS));
  const renamed = JSON.parse(text1); renamed.network = "Standalone Network ; February 2017";
  await capture(() => c1.restoreKeys(new Blob([JSON.stringify(renamed)]), PASS));
  await capture(() => c1.restoreKeys(new Blob(["{\"kind\":\"stealthbridge-shielded-keys\",\"version\":2}"]), PASS));
  await capture(() => c1.restoreKeys(new Blob([text1]), PASS));
  await capture(() => c1.backupKeys("short"));
  secrets["db key (wallet device)"] = await openSecret(store1, "db-key");
  const file1 = JSON.parse(text1);
  secrets["backup Argon2id key"] = await backupKeyBytesV2(PASS, Buffer.from(file1.kdf.salt, "base64"));
  const plain1 = await decryptBackup(text1, PASS, { networkPassphrase: TESTNET });
  secrets["backup plaintext"] = JSON.stringify(plain1);
  await capture(() => c1.disconnect());

  // 2. Wallet without SEP-53: device key; backup; restore on a fresh device.
  const store2 = new WatchedStore();
  const c2 = privateClient(store2);
  const albedo = { address: "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR", signTransaction: refuse, signAuthEntry: refuse };
  await capture(() => c2.connectSigner("albedo", albedo));
  const blob2 = await capture(() => c2.backupKeys(PASS));
  secrets["device seed"] = await openSecret(store2, `device-seed:${albedo.address}`);
  secrets["db key (device)"] = await openSecret(store2, "db-key");
  const text2 = await blob2.text();
  secrets["device backup plaintext"] = JSON.stringify(await decryptBackup(text2, PASS, { networkPassphrase: TESTNET }));
  const c2b = privateClient(new WatchedStore());
  await capture(() => c2b.restoreKeys(new Blob([text2]), WRONG));
  await capture(() => c2b.restoreKeys(new Blob([text2]), PASS));
  await capture(() => c2b.connectSigner("albedo", albedo));
  await capture(() => c2b.disconnect());

  // 3. A wallet whose signMessage fails, one that signs with another key, one that declines; an upstream that fails.
  const liar = await deviceIdentity(await seedOf("leak-test other key"));
  secrets["liar seed"] = await seedOf("leak-test other key");
  secrets["liar signature"] = Buffer.from(await liar.signMessage(keyDerivationMessage(KDF, TESTNET)), "base64");
  await capture(() => privateClient(new WatchedStore()).connectSigner("xbull", { ...signer, signMessage: async () => { throw new Error("extension crashed"); } }));
  await capture(() => privateClient(new WatchedStore()).connectSigner("xbull", { ...signer, signMessage: (m) => liar.signMessage(m) }));
  await capture(() => privateClient(new WatchedStore()).connectSigner("xbull", { ...signer, signMessage: async () => { throw Object.assign(new Error("User declined"), { code: -4 }); } }));
  await capture(() => privateClient(new WatchedStore(), fakeUpstream({ deriveFails: true })).connectSigner("varial", signer));

  // 4. Passkey account: PRF and no PRF; open, backup, restore (wrong and right), connect, backup through the client.
  const auth = new FakeAuthenticator({ prf: "create" });
  const store4 = new WatchedStore();
  const { record } = await capture(() => createPasskeyAccount({ guardian: albedo.address, userName: "t", keyStore: store4, credentials: auth }));
  const [cred] = auth.creds.values();
  const prf = new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", cred.secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), await prfSalt()));
  secrets["PRF secret"] = cred.secret;
  secrets["PRF output"] = prf;
  secrets["PRF-derived seed"] = await shieldedSeedFromPrf(prf);
  const fresh = new WatchedStore();
  const pk = await capture(() => openPasskeyAccount(record, { keyStore: fresh, credentials: auth.syncedCopy() }));
  await capture(() => pk.identity());
  const pblob = await capture(() => backupPasskeyKeys(record, PASS, store4));
  const ptext = await pblob.text();
  secrets["passkey backup plaintext"] = JSON.stringify(await decryptBackup(ptext, PASS, { networkPassphrase: P.networkPassphrase }));
  secrets["db key (passkey)"] = await openSecret(store4, "db-key");
  await capture(() => restorePasskeyBackup(record, { file: ptext, passphrase: WRONG }, { keyStore: new WatchedStore() }));
  await capture(() => restorePasskeyBackup(record, { file: text2, passphrase: PASS }, { keyStore: new WatchedStore() })); // another account's file
  await capture(() => restorePasskeyBackup(record, { file: ptext, passphrase: PASS }, { keyStore: new WatchedStore() }));
  const c4 = privateClient(store4);
  await capture(() => c4.connectPasskey(pk));
  await capture(() => c4.backupKeys(PASS));
  const nprf = new FakeAuthenticator({ prf: "none" });
  const store5 = new WatchedStore();
  const r5 = await capture(() => createPasskeyAccount({ guardian: albedo.address, userName: "t", keyStore: store5, credentials: nprf }));
  secrets["no-PRF device seed"] = await openSecret(store5, `device-seed:${r5.record.address}`);
  await capture(() => backupPasskeyKeys(r5.record, "short", store5));
  secrets.passphrase = PASS;
  secrets["wrong passphrase"] = WRONG;

  // ---------------------------------------------------------------- scan
  for (const [name, value] of Object.entries(secrets)) assert.ok(value && value.length >= 12, `test setup: ${name} is known`);
  assert.ok(out.errors.length >= 10, `expected the failing flows to throw (got ${out.errors.length})`);
  assert.ok(out.progress.length > 0 && out.network.length > 0 && out.stored.length > 0, "every sink saw output");
  const sinks = {
    errors: out.errors.map((e) => errorText(e)).join("\n"),
    console: out.console.join("\n"),
    progress: out.progress.join("\n"),
    network: out.network.join("\n"),
    // Backup blobs are returned on purpose: their ciphertext is scanned like the rest.
    returned: (await Promise.all(out.returned.map(async (r) => (r instanceof Blob ? r.text() : inspect(r, { depth: 8 }))))).join("\n"),
    stored: out.stored.join("\n"),
  };
  const leaks = [];
  for (const [sink, text] of Object.entries(sinks)) {
    for (const [name, value] of Object.entries(secrets)) {
      const flat = text.replace(/\s+/g, "");
      for (const form of encodings(value)) if (form.length >= 16 && (text.includes(form) || flat.includes(form))) leaks.push(`${name} in ${sink}`);
    }
  }
  assert.deepEqual([...new Set(leaks)], []);
});
