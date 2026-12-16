import { test } from "node:test";
import assert from "node:assert/strict";
import { keyDerivationMessage, verifySep53, decodeWalletSignature, toBase64 } from "../dist/private/sep53.js";
import { deviceIdentity } from "../dist/private/device-key.js";
import { encryptBackup, decryptBackup } from "../dist/private/backup.js";
import { MemoryKeyStore, sealSecret, openSecret } from "../dist/private/keystore.js";
import { toBaseUnits, fromBaseUnits } from "../dist/private/amounts.js";
import { formatShieldedAddress, parseRecipient } from "../dist/private/address.js";
import { WALLETS } from "../dist/private/wallets.js";
import { createPrivateClient, PrivateError } from "../dist/private/index.js";

const TESTNET = "Test SDF Network ; September 2015";
// Fixed, publicly known TEST-ONLY seed (32 bytes of 0x01). Never fund it on mainnet.
const SEED = new Uint8Array(32).fill(1);
const ADDRESS = "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR";
// `stellar message sign --sign-with-key <seed above>` (Stellar CLI 30.0.1, Rust ed25519-dalek)
const CLI_SIGNATURE = "iGxKt7pyAL/WSNnGfwsK5RCkIxS9pGn+EojYb0swHpIN1xhvDbolwbuMDmf9so5lUfeqbuU5KwQsHcoXDo0qBA==";

test("key-derivation message matches upstream 0.5.0 byte for byte", () => {
  assert.equal(keyDerivationMessage(" Nethermind ", TESTNET),
    "Privacy Pool Key Derivation [v1] (Nethermind) on Testnet (Test SDF Network ; September 2015)\n" +
    "WARNING: signing this gives full control of your private funds. Only sign in the Stellar Private Payments app or CLI.");
  assert.match(keyDerivationMessage("tests", "Standalone Network ; February 2017"), /\(tests\) on Standalone Network ; February 2017\n/);
});

test("same account, same SEP-53 signature: WebCrypto device signer equals the Stellar CLI", async () => {
  const device = await deviceIdentity(SEED.slice());
  assert.equal(device.address, ADDRESS);
  const message = keyDerivationMessage("Nethermind", TESTNET);
  // Ed25519 is deterministic, so every SEP-53 implementation must produce these
  // exact bytes, and so derive identical shielded keys for the same G… account.
  assert.equal(await device.signMessage(message), CLI_SIGNATURE);
  assert.equal(await verifySep53(ADDRESS, message, decodeWalletSignature(CLI_SIGNATURE)), true);
});

test("a signature by another key, for another message, or tampered is refused", async () => {
  const message = keyDerivationMessage("Nethermind", TESTNET);
  const sig = decodeWalletSignature(CLI_SIGNATURE);
  const other = await deviceIdentity(new Uint8Array(32).fill(2));
  assert.equal(await verifySep53(other.address, message, sig), false);
  assert.equal(await verifySep53(ADDRESS, keyDerivationMessage("Nethermind", "Standalone Network ; February 2017"), sig), false);
  const bad = sig.slice(); bad[0] ^= 1;
  assert.equal(await verifySep53(ADDRESS, message, bad), false);
  assert.equal(await verifySep53("not-an-address", message, sig), false);
});

test("wallet signatures decode from base64 (Varial, xBull) and hex (Bitget) to the same bytes", () => {
  const raw = decodeWalletSignature(CLI_SIGNATURE);
  const hex = Buffer.from(raw).toString("hex");
  assert.deepEqual(decodeWalletSignature(hex), raw);
  assert.deepEqual(decodeWalletSignature("0x" + hex), raw);
  assert.equal(toBase64(raw), CLI_SIGNATURE);
  assert.equal(decodeWalletSignature("zz"), null);
});

test("sealed secrets round-trip and never appear in plaintext in the store", async () => {
  const store = new MemoryKeyStore();
  await sealSecret(store, "device-seed:G", SEED);
  const sealed = await store.get("secret:device-seed:G");
  assert.ok(!Buffer.from(sealed.ciphertext).includes(Buffer.from(SEED)));
  assert.deepEqual(await openSecret(store, "device-seed:G"), SEED);
  const wrapping = await store.get("wrapping-key");
  assert.equal(wrapping.extractable, false);
  // Sealed under one name, it cannot be opened as another.
  await store.put("secret:other", sealed);
  await assert.rejects(openSecret(store, "other"));
});

test("backup file: passphrase round trip; wrong passphrase, edits and short passphrases fail", async () => {
  const payload = { owner: ADDRESS, wallet: ADDRESS, keySource: "device-key", deviceSeed: toBase64(SEED),
    databaseKey: toBase64(new Uint8Array(32).fill(7)), createdAt: "2026-12-01T00:00:00.000Z" };
  const ctx = { networkPassphrase: TESTNET, purpose: "wallet-keys" };
  const text = await encryptBackup(payload, "correct horse battery staple", ctx);
  assert.ok(!text.includes(payload.deviceSeed));
  assert.deepEqual(await decryptBackup(text, "correct horse battery staple", ctx), payload);
  await assert.rejects(decryptBackup(text, "wrong passphrase!!", ctx), (e) => e.code === "INVALID_INPUT");
  const edited = JSON.parse(text); edited.kdf.iterations = 4;
  await assert.rejects(decryptBackup(JSON.stringify(edited), "correct horse battery staple", ctx), (e) => e.code === "INVALID_INPUT");
  await assert.rejects(encryptBackup(payload, "short", ctx), (e) => e.code === "INVALID_INPUT");
  await assert.rejects(decryptBackup("{}", "correct horse battery staple", ctx), (e) => e.code === "INVALID_INPUT");
});

test("amounts are exact decimal strings, never floats", () => {
  assert.equal(toBaseUnits("12.5"), 125000000n);
  assert.equal(toBaseUnits("0.0000001"), 1n);
  assert.equal(fromBaseUnits(125000000n), "12.5");
  assert.equal(fromBaseUnits(30000000n), "3");
  for (const bad of ["0", "-1", "1e3", "1.00000001", "", " ", "1,5", 1.5]) {
    assert.throws(() => toBaseUnits(bad), (e) => e instanceof PrivateError && e.code === "INVALID_INPUT", String(bad));
  }
});

test("recipients: shielded address text or a G… account", () => {
  const note = "0x" + "ab".repeat(32), enc = "cd".repeat(1216);
  const text = formatShieldedAddress(note, enc);
  assert.ok(text.startsWith("sbz1:"));
  assert.deepEqual(parseRecipient(text), { kind: "keys", notePublicKey: "ab".repeat(32), encryptionPublicKey: enc });
  assert.deepEqual(parseRecipient(" " + ADDRESS + " "), { kind: "account", address: ADDRESS });
  assert.throws(() => parseRecipient("sbz1:abc:def"), (e) => e.code === "INVALID_INPUT");
  assert.throws(() => parseRecipient("CA" + "A".repeat(54)), (e) => e.code === "INVALID_INPUT");
});

test("wallet table covers every agreed wallet id and marks the ones without signMessage", () => {
  assert.deepEqual(Object.keys(WALLETS).sort(), ["albedo", "bitget", "hana", "hot-wallet", "klever", "ledger", "lobstr",
    "onekey", "rabet", "trezor", "varial", "wallet_connect", "xbull"]);
  assert.equal(WALLETS.varial.name, "Varial (formerly Freighter)");
  assert.deepEqual(Object.keys(WALLETS).filter((id) => !WALLETS[id].signMessage).sort(), ["albedo", "ledger", "rabet", "trezor"]);
  assert.equal(WALLETS.ledger.kitId, "LEDGER");
  assert.equal(WALLETS.trezor.kitId, "TREZOR");
  assert.equal(WALLETS.bitget.kitId, "BitgetWallet");
});

test("the client refuses mainnet and pools outside the deployment", () => {
  const base = { network: "testnet", rpcUrl: "http://x", horizonUrl: "http://x", networkPassphrase: TESTNET,
    deployment: { network: "testnet", kdf_domain: "Nethermind", pools: [{ poolContractId: "CPOOL", tokenContractId: "CT", enabled: true, asset: { kind: "native" } }] },
    pools: { EURC: "CPOOL" }, poolCode: false, circuitsBaseUrl: "/c/", circuitLock: {}, keyStore: new MemoryKeyStore() };
  assert.throws(() => createPrivateClient({ ...base, networkPassphrase: "Public Global Stellar Network ; September 2015" }), (e) => e.code === "MAINNET_BLOCKED");
  assert.throws(() => createPrivateClient({ ...base, network: "mainnet" }), (e) => e.code === "MAINNET_BLOCKED");
  assert.throws(() => createPrivateClient({ ...base, pools: { EURC: "COTHER" } }), (e) => e.code === "INVALID_INPUT");
  assert.equal(createPrivateClient(base).capabilities(), null);
});

test("without Stellar Wallets Kit installed, listing wallets fails with a typed error", async () => {
  const client = createPrivateClient({ network: "testnet", rpcUrl: "http://x", networkPassphrase: TESTNET,
    deployment: { network: "testnet", kdf_domain: "Nethermind", pools: [] }, pools: {}, poolCode: false, circuitsBaseUrl: "/c/",
    circuitLock: {}, keyStore: new MemoryKeyStore() });
  await assert.rejects(client.listWallets(), (e) => e instanceof PrivateError && e.code === "UNSUPPORTED_WALLET");
  await assert.rejects(client.getShieldedAddress(), (e) => e.code === "KEYS_MISSING");
  await assert.rejects(client.shield("EURC", "1"), (e) => e.code === "INVALID_INPUT" || e.code === "KEYS_MISSING");
});
