// Shielded keys of a passkey account never come from on-chain or other public
// data (C3 sdk#49, C10 sdk#52): the passkey's public key, credential id, user
// handle, the account address and the guardian are all public; the only input
// to the keys is the PRF output, an HMAC under a secret inside the
// authenticator. Keep this true.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPasskeyAccount, openPasskeyAccount, shieldedSeedFromPrf, prfSalt, isPrivateError } from "../dist/passkey/index.js";
import { MemoryKeyStore } from "../dist/private/index.js";
import { deviceIdentity } from "../dist/private/device-key.js";
import { strkeyPayload } from "../dist/wallet.js";
import { FakeAuthenticator } from "./helpers/fake-webauthn.mjs";

const GUARDIAN = "GDFLUSBRWIWHOSDHCK7CQKPTSOO5FB4UBJJEQMJQLVJKIPLCKSMVDHIT";
const sha = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const hmac = async (key, msg) => new Uint8Array(await crypto.subtle.sign("HMAC",
  await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), msg));

async function created() {
  const store = new MemoryKeyStore();
  const auth = new FakeAuthenticator({ prf: "create" });
  const { record } = await createPasskeyAccount({ guardian: GUARDIAN, userName: "t", keyStore: store, credentials: auth });
  const [cred] = auth.creds.values();
  return { record, auth, cred };
}

test("the keys come from the PRF secret: same public data, another PRF secret, other keys (and refused)", async () => {
  const { record, auth, cred } = await created();
  // Sanity: the PRF output for the fixed input, through the documented HKDF, is the account's key.
  const prf = await hmac(cred.secret, await prfSalt());
  assert.equal((await deviceIdentity(await shieldedSeedFromPrf(prf))).address, record.shieldedOwner);

  // An authenticator with everything public identical (credential id, P-256 key, user handle, RP ID)
  // but a different hmac-secret.
  const twin = auth.syncedCopy();
  for (const [id, c] of twin.creds) twin.creds.set(id, { ...c, secret: crypto.getRandomValues(new Uint8Array(32)) });
  const [tc] = twin.creds.values();
  assert.deepEqual(tc.pub, cred.pub);
  assert.deepEqual(tc.userHandle, cred.userHandle);
  const other = await shieldedSeedFromPrf(await hmac(tc.secret, await prfSalt()));
  assert.notEqual((await deviceIdentity(other)).address, record.shieldedOwner);
  // On a new device it can't open the account's keys: the record's owner check refuses.
  const acct = await openPasskeyAccount(record, { keyStore: new MemoryKeyStore(), credentials: twin });
  await assert.rejects(acct.identity(), (e) => isPrivateError(e, "ACCOUNT_MISMATCH"));
  // The real synced passkey does.
  const real = await openPasskeyAccount(record, { keyStore: new MemoryKeyStore(), credentials: auth.syncedCopy() });
  assert.equal((await real.identity()).address, record.shieldedOwner);
});

test("no public field, through the same derivation, reproduces the account's keys", async () => {
  const { record, cred } = await created();
  const enc = new TextEncoder();
  const cid = Buffer.from(record.credentialId, "base64url");
  const pub = Buffer.from(record.publicKey, "hex");
  const publicInputs = {
    "account address": strkeyPayload(record.address).bytes,
    "guardian": strkeyPayload(record.guardian).bytes,
    "sha256(credential id)": await sha(cid),
    "sha256(public key)": await sha(pub),
    "public key x": pub.subarray(1, 33),
    "public key y": pub.subarray(33, 65),
    "sha256(user handle)": await sha(cred.userHandle),
    "user handle key": cred.userHandle.subarray(1, 33),
    "PRF input": await prfSalt(),
    "sha256(rp id)": await sha(enc.encode(record.rpId)),
    "sha256(address string)": await sha(enc.encode(record.address)),
  };
  for (const [name, bytes] of Object.entries(publicInputs)) {
    assert.equal(bytes.length, 32, name);
    // As the PRF output, and as the seed itself.
    assert.notEqual((await deviceIdentity(await shieldedSeedFromPrf(new Uint8Array(bytes)))).address, record.shieldedOwner, `${name} as PRF output`);
    assert.notEqual((await deviceIdentity(new Uint8Array(bytes))).address, record.shieldedOwner, `${name} as seed`);
  }
  // And the stored record (public by design) holds nothing of the seed.
  const seed = await shieldedSeedFromPrf(await hmac(cred.secret, await prfSalt()));
  const json = JSON.stringify(record);
  for (const enc2 of ["hex", "base64", "base64url"]) assert.ok(!json.includes(Buffer.from(seed).toString(enc2)), enc2);
});
