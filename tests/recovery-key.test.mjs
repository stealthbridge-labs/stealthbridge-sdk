// A dedicated recovery key as guardian (sdk#61): it exists outside this page
// only as an encrypted file, signs only for its own passkey account, and
// replaces a lost passkey from that file. Also the sign-in key of a user
// without a wallet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import {
  PERSONAL_PASSKEY_TESTNET as P, activateRecoveryKey, backupPasskeyKeys, buildPasskeyDeployment, createPasskeyAccount, createRecoveryKey,
  isPrivateError, openPasskeyAccount, openRecoveryKey, replacePasskey, restorePasskeyAccount, signAccountAuthEntry,
} from "../dist/passkey/index.js";
import { MemoryKeyStore, verifySep53 } from "../dist/private/index.js";
import { decryptBackup } from "../dist/private/backup.js";
import { encodeTransaction, fromB64, toB64 } from "../dist/passkey/xdr.js";
import { strkeyPayload } from "../dist/wallet.js";
import { FakeAuthenticator } from "./helpers/fake-webauthn.mjs";
import { FakeChain } from "./helpers/fake-chain.mjs";

const NET = { networkPassphrase: P.networkPassphrase };
const PASS = "recovery test passphrase";
const keyDataOf = (r) => Buffer.concat([Buffer.from(r.publicKey, "hex"), Buffer.from(r.credentialId, "base64url")]);
const { signer, backup } = await createRecoveryKey(PASS);
const file = await backup.text();

async function account() {
  const auth = new FakeAuthenticator({ prf: "create" }), store = new MemoryKeyStore(), chain = new FakeChain();
  const { record } = await createPasskeyAccount({ guardian: signer.address, userName: "t", keyStore: store, credentials: auth });
  chain.add(record.address, signer.address, keyDataOf(record));
  return { auth, store, chain, record };
}

test("the key leaves only as an encrypted file, which opens the same key and nothing else", async () => {
  const { deviceSeed } = await decryptBackup(file, PASS, { ...NET, purposes: ["recovery-key"] });
  const hex = Buffer.from(deviceSeed, "base64").toString("hex");
  for (const out of [file, inspect(signer, { depth: 8, showHidden: true })]) assert.ok(!out.includes(deviceSeed) && !out.includes(hex));
  assert.equal((await openRecoveryKey(file, PASS)).address, signer.address);
  await assert.rejects(openRecoveryKey(file, "another passphrase"), (e) => isPrivateError(e, "INVALID_INPUT") && !inspect(e).includes("another"));
  await assert.rejects(decryptBackup(file, PASS, NET), (e) => isPrivateError(e, "INVALID_INPUT"), "never read as shielded keys");
  const { record, store } = await account();
  await assert.rejects(openRecoveryKey(await backupPasskeyKeys(record, PASS, store), PASS), (e) => isPrivateError(e, "INVALID_INPUT"));
});

test("it approves its account's deployment, and replaces a lost passkey from the two files on a new device", async () => {
  const { record, store, chain } = await account();
  const d = await buildPasskeyDeployment(record, { expirationLedger: 1000 });
  assert.equal((await signAccountAuthEntry(d.entry, signer, { ...NET, expirationLedger: 1000 })).credentials.signature.type, "vec");
  const keys = await (await backupPasskeyKeys(record, PASS, store)).text();
  // Everything but the two files is gone.
  let sent;
  const rpc = async (m, p) => { if (m === "sendTransaction") sent = p.transaction; return chain.rpc(m, p); };
  const laptop = new MemoryKeyStore(), auth = new FakeAuthenticator({ prf: "none" });
  const r = await replacePasskey({}, { guardian: await openRecoveryKey(file, PASS), rpc, keyStore: laptop, credentials: auth, backup: { file: keys, passphrase: PASS } });
  assert.equal(r.record.address, record.address, "the backup names the account");
  assert.equal(r.record.shieldedOwner, record.shieldedOwner, "same private keys");
  assert.notEqual(r.record.credentialId, record.credentialId);
  // The transaction's signature is the guardian's, over this network's hash of it.
  const b = fromB64(sent), pub = strkeyPayload(signer.address).bytes, n = b.length - 76;
  assert.deepEqual([...b.subarray(n, n + 12)], [0, 0, 0, 1, ...pub.subarray(28), 0, 0, 0, 64]);
  const id = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(P.networkPassphrase)));
  const hash = await crypto.subtle.digest("SHA-256", Buffer.concat([id, b.subarray(0, n)]));
  assert.ok(await crypto.subtle.verify("Ed25519", await crypto.subtle.importKey("raw", pub, "Ed25519", false, ["verify"]), b.subarray(-64), hash));
  // And a third device opens the replaced account.
  const third = await restorePasskeyAccount({ rpc, keyStore: new MemoryKeyStore(), credentials: auth, backup: { file: keys, passphrase: PASS } });
  assert.equal(third.guardian, signer.address);
});

test("it signs nothing else", async () => {
  const { record } = await account();
  const tx = (source, fn) => toB64(encodeTransaction({ source, fee: 100, sequence: 1n, auth: [], func: { kind: "invoke", call: { contract: record.address, fn, args: [] } } }));
  const other = (await createRecoveryKey(PASS)).signer.address;
  for (const bad of [tx(signer.address, "transfer"), tx(other, "rotate_passkey"), "AAAA"]) await assert.rejects(signer.signTransaction(bad, NET), (e) => isPrivateError(e, "INVALID_INPUT"));
  await assert.rejects(signer.signAuthEntry(toB64(new Uint8Array(64)), NET), (e) => isPrivateError(e, "INVALID_INPUT"));
  const mainnet = { networkPassphrase: "Public Global Stellar Network ; September 2015" };
  await assert.rejects(signer.signTransaction(tx(signer.address, "rotate_passkey"), mainnet), (e) => isPrivateError(e, "MAINNET_BLOCKED"));
});

test("activation funds a missing account once, and says so when the ledger doesn't show it", async () => {
  const chain = new FakeChain(), asked = [];
  let exists = false;
  const rpc = async (m, p) => (m === "getLedgerEntries" && !exists ? { entries: [] } : chain.rpc(m, p));
  const fetch = async (url, init) => { asked.push([url, init.credentials]); exists = true; return new Response("{}"); };
  await activateRecoveryKey(signer.address, { rpc, fetch });
  await activateRecoveryKey(signer.address, { rpc, fetch });
  assert.deepEqual(asked, [[`https://friendbot.stellar.org/?addr=${signer.address}`, "omit"]]);
});

test("the sign-in key is the same on every device, asks for the passkey, and is none of the account's other keys", async () => {
  const { record, store, auth } = await account();
  const here = await openPasskeyAccount(record, { keyStore: store, credentials: auth });
  const id = await here.signInIdentity();
  const there = await openPasskeyAccount(record, { keyStore: new MemoryKeyStore(), credentials: auth.syncedCopy() });
  assert.equal((await there.signInIdentity({ prompt: false })).address, id.address);
  assert.ok(![record.shieldedOwner, record.guardian, record.address].includes(id.address));
  assert.equal(await verifySep53(id.address, "Sign in", fromB64(await id.signMessage("Sign in"))), true);
  const cancelled = await openPasskeyAccount(record, { keyStore: store, credentials: { get: async () => { throw new DOMException("no", "NotAllowedError"); }, create: async () => null } });
  await assert.rejects(cancelled.signInIdentity(), (e) => isPrivateError(e, "PASSKEY_REJECTED"));
});
