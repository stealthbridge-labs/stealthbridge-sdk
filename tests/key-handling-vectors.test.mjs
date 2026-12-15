// The key-handling test vectors published in PRIVACY-MODEL.md ("Key
// handling", between the key-handling-vectors markers): every value is
// recomputed here, so the document can't drift from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { keyDerivationMessage, sep53Digest, verifySep53, decodeWalletSignature } from "../dist/private/sep53.js";
import { deviceIdentity } from "../dist/private/device-key.js";
import { encryptBackup, decryptBackup, backupKeyBytesV2 } from "../dist/private/backup.js";
import { shieldedSeedFromPrf, PRF_SALT_LABEL, prfSalt } from "../dist/passkey/index.js";

const hex = (b) => Buffer.from(b).toString("hex");
const doc = await readFile(new URL("../PRIVACY-MODEL.md", import.meta.url), "utf8");
const block = /<!-- key-handling-vectors:start -->\s*```json\n([\s\S]*?)\n```\s*<!-- key-handling-vectors:end -->/.exec(doc);
const V = JSON.parse(block?.[1] ?? "null");
const upstreamVectors = JSON.parse(await readFile(new URL("./fixtures/spp-key-vectors.testnet.json", import.meta.url), "utf8"));

test("PRIVACY-MODEL.md carries the vectors block", () => {
  assert.ok(V, "PRIVACY-MODEL.md must hold a ```json block between the key-handling-vectors markers");
});

test("vector: SEP-53 message, digest and signature; upstream's hashes and keys for that account", async () => {
  const v = V.sep53;
  assert.equal(keyDerivationMessage(v.kdfDomain, v.networkPassphrase), v.message);
  assert.equal(hex(await sep53Digest(v.message)), v.sep53Digest);
  const id = await deviceIdentity(Buffer.from(v.seed, "hex"));
  assert.equal(id.address, v.account);
  assert.equal(await id.signMessage(v.message), v.signature);
  const sig = decodeWalletSignature(v.signature);
  assert.equal(await verifySep53(v.account, v.message, sig), true);
  const sha = async (domain) => hex(await crypto.subtle.digest("SHA-256", Buffer.concat([Buffer.from(domain), Buffer.from(sig)])));
  assert.equal(await sha("privacy-pool/note-key/v1"), v.noteKeyHash);
  assert.equal(await sha("privacy-pool/encryption-key/v1"), v.encryptionKeyIkm);
  // Bound to the pinned upstream CLI's own derivation for this seed.
  assert.equal(upstreamVectors.kdfDomain, v.kdfDomain);
  const up = upstreamVectors.vectors.find((x) => x.account === v.account);
  assert.equal(up.notePublicKey, v.notePublicKey);
});

test("vector: passkey PRF input, HKDF and the shielded owner", async () => {
  const v = V.passkeyPrf;
  assert.equal(PRF_SALT_LABEL, v.saltLabel);
  assert.equal(hex(await prfSalt()), v.prfInput);
  const seed = await shieldedSeedFromPrf(new Uint8Array(Buffer.from(v.prfOutput, "hex")));
  assert.equal(hex(seed), v.seed);
  // Independently, with WebCrypto HKDF and the documented salt and info.
  const base = await crypto.subtle.importKey("raw", Buffer.from(v.prfOutput, "hex"), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: Buffer.from(v.hkdfSalt), info: Buffer.from(v.hkdfInfo) }, base, 256);
  assert.equal(hex(bits), v.seed);
  assert.equal((await deviceIdentity(seed)).address, v.shieldedOwner);
});

test("vector: backup version 2, exact for a fixed salt and IV, and it opens", async () => {
  const v = V.backupV2;
  const salt = new Uint8Array(Buffer.from(v.salt, "hex")), iv = new Uint8Array(Buffer.from(v.iv, "hex"));
  assert.equal(hex(await backupKeyBytesV2(v.passphrase, salt)), v.argon2idKey);
  const text = await encryptBackup(v.payload, v.passphrase, { networkPassphrase: v.networkPassphrase, purpose: v.purpose }, { salt, iv });
  assert.deepEqual(JSON.parse(text), v.file);
  assert.deepEqual(await decryptBackup(JSON.stringify(v.file), v.passphrase, { networkPassphrase: v.networkPassphrase }), v.payload);
});
