// Key handling (C3, sdk#49): the backup file format (Argon2id + AES-GCM,
// versioned, version 1 still read) and wiping the note database key.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as nodeCrypto from "node:crypto";
import { argon2id } from "@noble/hashes/argon2.js";
import { deviceIdentity } from "../dist/private/device-key.js";
import { encryptBackup, decryptBackup, backupKeyBytesV2, BACKUP_ARGON2ID } from "../dist/private/backup.js";
import { MemoryKeyStore, openSecret } from "../dist/private/keystore.js";
import { createPrivateClient } from "../dist/private/index.js";

const TESTNET = "Test SDF Network ; September 2015";
const hex = (b) => Buffer.from(b).toString("hex");
const legacy = JSON.parse(await readFile(new URL("./fixtures/backup-v1.json", import.meta.url), "utf8"));

// ------------------------------------------------------------- db key wiped

let realFetch;
beforeEach(() => {
  globalThis.window = new EventTarget();
  realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { sequence: 1 } }));
});
afterEach(() => { delete globalThis.window; globalThis.fetch = realFetch; });

test("the note database key handed to upstream is wiped once the database is open", async () => {
  const handed = [];
  const account = { async derivePrivacyKeys() { return {}; }, free() {} };
  const m = {
    default: async () => undefined, TX_PROGRESS_EVENT: "spp:tx",
    // Upstream 0.5.0 copies what keyProvider returns, then wipes its copy.
    Storage: { open: async ({ keyProvider }) => { const k = await keyProvider("spp.encrypted.db", "create"); handed.push(k); assert.equal(k.length, 32); return { close: async () => {} }; } },
    Client: { new: async () => ({ async prepareProvers() {}, async account() { return account; }, async backgroundSync() {}, stopBackgroundSync() {}, dispose() {} }) },
  };
  const store = new MemoryKeyStore();
  const client = createPrivateClient({
    network: "testnet", rpcUrl: "http://rpc.test", networkPassphrase: TESTNET,
    deployment: { network: "testnet", kdf_domain: "tests", pools: [{ poolContractId: "CPOOL", tokenContractId: "CTOKEN", enabled: true, asset: { kind: "native" } }] },
    pools: { XLM: "CPOOL" }, poolCode: false, circuitsBaseUrl: "/c/", circuitLock: {}, keyStore: store, loadUpstream: async () => m,
  });
  const refuse = async () => { throw new Error("not used"); };
  await client.connectSigner("albedo", { address: "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR", signTransaction: refuse, signAuthEntry: refuse });
  assert.equal(handed.length, 1);
  assert.ok(handed[0].every((b) => b === 0), "the SDK's copy of the database key is wiped after open");
  const stored = await openSecret(store, "db-key");
  assert.ok(stored.some((b) => b !== 0), "the sealed key itself is intact");
});

// ------------------------------------------------------------------ backups

const PAYLOAD = { owner: "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR", wallet: "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR",
  keySource: "device-key", deviceSeed: Buffer.alloc(32, 1).toString("base64"), databaseKey: Buffer.alloc(32, 7).toString("base64"), createdAt: "2026-12-15T00:00:00.000Z" };
const PASS = "correct horse battery staple";
const WALLET_CTX = { networkPassphrase: TESTNET, purpose: "wallet-keys" };

test("new backups are version 2: Argon2id 64 MiB / 3 passes / 4 lanes, AES-GCM, network and purpose named", async () => {
  const file = JSON.parse(await encryptBackup(PAYLOAD, PASS, WALLET_CTX));
  assert.equal(file.version, 2);
  assert.equal(file.network, TESTNET);
  assert.equal(file.purpose, "wallet-keys");
  assert.deepEqual({ ...file.kdf, salt: undefined }, { name: "argon2id", version: 19, memoryKiB: 65536, iterations: 3, parallelism: 4, salt: undefined });
  assert.ok(file.kdf.memoryKiB >= 65536, "at least 64 MiB");
  assert.deepEqual(BACKUP_ARGON2ID, { memoryKiB: 65536, iterations: 3, parallelism: 4 });
  assert.equal(Buffer.from(file.kdf.salt, "base64").length, 16);
  assert.equal(Buffer.from(file.cipher.iv, "base64").length, 12);
  assert.equal(file.cipher.name, "AES-GCM");
  // Fresh randomness per file.
  const again = JSON.parse(await encryptBackup(PAYLOAD, PASS, WALLET_CTX));
  assert.notEqual(again.kdf.salt, file.kdf.salt);
  assert.notEqual(again.cipher.iv, file.cipher.iv);
});

test("every header field is authenticated: editing any one fails decryption", async () => {
  const text = await encryptBackup(PAYLOAD, PASS, WALLET_CTX);
  assert.deepEqual(await decryptBackup(text, PASS, { networkPassphrase: TESTNET }), PAYLOAD);
  const edits = [
    (f) => { f.purpose = "passkey-account-keys"; },
    (f) => { f.kdf.memoryKiB = 131072; },
    (f) => { f.kdf.iterations = 4; },
    (f) => { f.kdf.parallelism = 1; },
    (f) => { f.kdf.salt = Buffer.alloc(16, 9).toString("base64"); },
    (f) => { f.cipher.iv = Buffer.alloc(12, 9).toString("base64"); },
    (f) => { const c = Buffer.from(f.ciphertext, "base64"); c[0] ^= 1; f.ciphertext = c.toString("base64"); },
  ];
  for (const edit of edits) {
    const f = JSON.parse(text); edit(f);
    await assert.rejects(decryptBackup(JSON.stringify(f), PASS, { networkPassphrase: TESTNET }), (e) => e.code === "INVALID_INPUT", String(edit));
  }
  // The network is bound twice: refused by name, and authenticated if renamed to match.
  const other = JSON.parse(text); other.network = "Standalone Network ; February 2017";
  await assert.rejects(decryptBackup(JSON.stringify(other), PASS, { networkPassphrase: TESTNET }), (e) => e.code === "INVALID_INPUT" && /another Stellar network/.test(e.message));
  await assert.rejects(decryptBackup(JSON.stringify(other), PASS, { networkPassphrase: other.network }), (e) => e.code === "INVALID_INPUT" && /Wrong passphrase/.test(e.message));
});

test("network and purpose are checked; costs outside the read bounds are refused before any work", async () => {
  const text = await encryptBackup(PAYLOAD, PASS, WALLET_CTX);
  await assert.rejects(decryptBackup(text, PASS, { networkPassphrase: "Public Global Stellar Network ; September 2015" }), (e) => /another Stellar network/.test(e.message));
  await assert.rejects(decryptBackup(text, PASS, { networkPassphrase: TESTNET, purposes: ["passkey-account-keys"] }), (e) => /another kind of keys/.test(e.message));
  for (const [k, v] of [["memoryKiB", 32768], ["memoryKiB", 1 << 22], ["iterations", 2], ["iterations", 1000], ["parallelism", 0], ["parallelism", 64]]) {
    const f = JSON.parse(text); f.kdf[k] = v;
    const started = performance.now();
    await assert.rejects(decryptBackup(JSON.stringify(f), PASS, { networkPassphrase: TESTNET }), (e) => /not a StealthBridge key backup/.test(e.message), `${k}=${v}`);
    assert.ok(performance.now() - started < 200, "refused without running Argon2id");
  }
  await assert.rejects(encryptBackup(PAYLOAD, PASS, { networkPassphrase: TESTNET, purpose: "other" }), (e) => e.code === "INVALID_INPUT");
});

test("the passphrase is NFC-normalised: a decomposed spelling opens a file made with the composed one", async () => {
  const composed = "pässwörd-for-backup-ü"; // NFC
  const decomposed = composed.normalize("NFD");
  assert.notEqual(composed, decomposed);
  const text = await encryptBackup(PAYLOAD, composed, WALLET_CTX);
  assert.deepEqual(await decryptBackup(text, decomposed, { networkPassphrase: TESTNET }), PAYLOAD);
});

test("version 1 backups written by 0.4.0-next.8 still restore (read-compatible)", async () => {
  const file = JSON.parse(legacy.file);
  assert.equal(file.version, 1);
  assert.equal(file.kdf.name, "PBKDF2");
  assert.deepEqual(await decryptBackup(legacy.file, legacy.passphrase, { networkPassphrase: TESTNET }), legacy.payload);
  // Version 1 names no network or purpose: it opens wherever the passphrase is right.
  assert.deepEqual(await decryptBackup(legacy.file, legacy.passphrase, { networkPassphrase: TESTNET, purposes: ["passkey-account-keys"] }), legacy.payload);
  await assert.rejects(decryptBackup(legacy.file, `${legacy.passphrase}!`, { networkPassphrase: TESTNET }), (e) => e.code === "INVALID_INPUT");
  const edited = JSON.parse(legacy.file); edited.kdf.iterations = 600001;
  await assert.rejects(decryptBackup(JSON.stringify(edited), legacy.passphrase, { networkPassphrase: TESTNET }), (e) => e.code === "INVALID_INPUT");
  // The seed in it still gives the owner it names: same keys, same notes.
  assert.equal((await deviceIdentity(Buffer.from(legacy.payload.deviceSeed, "base64"))).address, legacy.payload.owner);
});

test("a version 1 backup restores through the private client into a fresh device", async () => {
  const store = new MemoryKeyStore();
  const client = createPrivateClient({
    network: "testnet", rpcUrl: "http://rpc.test", networkPassphrase: TESTNET,
    deployment: { network: "testnet", kdf_domain: "tests", pools: [] }, pools: {}, poolCode: false, circuitsBaseUrl: "/c/", circuitLock: {}, keyStore: store,
    loadUpstream: async () => { throw new Error("not needed"); },
  });
  await client.restoreKeys(new Blob([legacy.file]), legacy.passphrase);
  assert.deepEqual(await openSecret(store, `device-seed:${legacy.payload.wallet}`), new Uint8Array(Buffer.from(legacy.payload.deviceSeed, "base64")));
  assert.deepEqual(await openSecret(store, "db-key"), new Uint8Array(Buffer.from(legacy.payload.databaseKey, "base64")));
  assert.equal(await client.lastBackupAt(), legacy.payload.createdAt);
});

test("Argon2id: the library matches RFC 9106 and OpenSSL at the backup's parameters", async () => {
  // RFC 9106 section 5.3 (Argon2id, version 0x13).
  const rfc = argon2id(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2), { t: 3, m: 32, p: 4, key: new Uint8Array(8).fill(3), personalization: new Uint8Array(12).fill(4), dkLen: 32 });
  assert.equal(hex(rfc), "0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659");
  const salt = new Uint8Array(16).fill(5);
  const ours = await backupKeyBytesV2(PASS, salt);
  if (typeof nodeCrypto.argon2Sync === "function") {
    const ossl = nodeCrypto.argon2Sync("argon2id", { message: Buffer.from(PASS), nonce: salt, parallelism: 4, tagLength: 32, memory: 65536, passes: 3 });
    assert.equal(hex(ours), hex(ossl));
  }
});
