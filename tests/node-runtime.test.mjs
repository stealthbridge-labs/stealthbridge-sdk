// The Node entry's own parts: the encrypted key file and the account in it.
// The whole flow with real proofs runs in tests/network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { createAccount, createNodePrivateClient, openAccount, FileKeyStore } from "../dist/private/node/index.js";
import { openSecret, sealSecret } from "../dist/private/keystore.js";
import { verifySep53 } from "../dist/private/sep53.js";

const PASS = "node-test passphrase: Walrus-7781";
const TESTNET = "Test SDF Network ; September 2015";
// Stellar's published SEP-5 test vector 1, account 0. Public, so never funded by us.
const SECRET = "SBGWSG6BTNCKCOB3DIFBGCVMUPQFYPA2G4O34RMTB343OYPXU5DJDVMN";
const ADDRESS = "GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6";
const dir = () => mkdtempSync(join(tmpdir(), "sb-node-test-"));
const code = (c) => (e) => e.code === c && !inspect(e, { depth: 8, showHidden: true }).includes(PASS) && !inspect(e, { depth: 8 }).includes(SECRET);

test("the key file is private, encrypted and only opens with its passphrase", async () => {
  const d = dir(), path = join(d, "keys.json");
  try {
    await assert.rejects(FileKeyStore.open(path, PASS), code("KEYS_MISSING"));
    await assert.rejects(FileKeyStore.open(path, "short", { create: true }), code("INVALID_INPUT"));
    const store = await FileKeyStore.open(path, PASS, { create: true });
    const secret = new TextEncoder().encode("a secret that must not be readable");
    await Promise.all([sealSecret(store, "one", secret), store.put("plain-label", "a label that must not be readable")]);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    const raw = readFileSync(path);
    for (const text of ["a secret", "a label", "plain-label", PASS]) assert.ok(!raw.includes(text));
    const again = await FileKeyStore.open(path, PASS);
    assert.deepEqual(await openSecret(again, "one"), secret);
    await assert.rejects(FileKeyStore.open(path, `${PASS}x`), code("INVALID_INPUT"));
    const file = JSON.parse(raw.toString()); file.kdf.iterations = 1;
    writeFileSync(path, JSON.stringify(file));
    await assert.rejects(FileKeyStore.open(path, PASS), code("INVALID_INPUT"));
  } finally { rmSync(d, { recursive: true }); }
});

test("an imported account signs for its own network only, and forgetting private keys keeps it", async () => {
  const d = dir();
  try {
    const store = await FileKeyStore.open(join(d, "keys.json"), PASS, { create: true });
    await assert.rejects(createAccount(store, SECRET.replace(/N$/, "M")), code("INVALID_INPUT"));
    await assert.rejects(createAccount(store, SECRET, { networkPassphrase: "Public Global Stellar Network ; September 2015" }), code("MAINNET_BLOCKED"));
    const signer = await createAccount(store, SECRET);
    assert.equal(signer.address, ADDRESS);
    await assert.rejects(createAccount(store), code("INVALID_INPUT"));
    const signature = new Uint8Array(Buffer.from(await signer.signMessage("hello"), "base64"));
    assert.ok(await verifySep53(ADDRESS, "hello", signature));
    await assert.rejects(signer.signTransaction("AAAA", { networkPassphrase: "Public Global Stellar Network ; September 2015" }), code("INVALID_INPUT"));
    await assert.rejects(signer.signAuthEntry(Buffer.alloc(80).toString("base64"), { networkPassphrase: TESTNET }), code("INVALID_INPUT"));
    assert.ok(!inspect(signer, { depth: 8, showHidden: true }).includes(SECRET));
    await sealSecret(store, "db-key", new Uint8Array(32));
    await store.clear();
    assert.equal(await openSecret(store, "db-key"), undefined);
    assert.equal((await openAccount(store)).address, ADDRESS);
  } finally { rmSync(d, { recursive: true }); }
});

test("a changed file of the pinned client is refused, and the folder is free again", async () => {
  const d = dir(), fake = dir();
  try {
    const open = () => createNodePrivateClient({ directory: d, passphrase: PASS, create: true, upstreamDirectory: fake, poolCode: false });
    const n = await open();
    await assert.rejects(open(), code("INVALID_INPUT"));
    const signer = await createAccount(n.keys);
    await assert.rejects(n.client.connectSigner("local-key", signer), (e) => ["ARTIFACT_MISMATCH", "NETWORK"].includes(e.code));
    await n.close();
    await (await open()).close();
  } finally { rmSync(d, { recursive: true }); rmSync(fake, { recursive: true }); }
});
