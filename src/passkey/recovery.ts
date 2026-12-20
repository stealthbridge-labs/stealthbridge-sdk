/**
 * A dedicated recovery key: an Ed25519 key made only to be a passkey
 * account's guardian, so the account isn't linked on the ledger to the wallet
 * the user pays with, and someone without a wallet can have one.
 *
 * The key leaves this module only inside an encrypted backup file (format v2,
 * purpose `recovery-key`). In memory it is a non-extractable signing key that
 * signs nothing but Testnet contract authorisations and a `rotate_passkey`
 * transaction from its own account. It isn't stored on the device: opening it
 * later takes the file and its passphrase.
 */
import { decryptBackup, encryptBackup } from "../private/backup.js";
import { deviceIdentity, newDeviceSeed, signingKey } from "../private/device-key.js";
import { PrivateError } from "../private/errors.js";
import type { StellarSigner } from "../private/types.js";
import { strkeyPayload } from "../wallet.js";
import { accountSequence, type Rpc } from "./account.js";
import { PERSONAL_PASSKEY_TESTNET } from "./profile.js";
import { XdrWriter, bytesEqual, concat, fromB64, readInvokeEnvelope, sha256, toB64 } from "./xdr.js";

const NETWORK = PERSONAL_PASSKEY_TESTNET.networkPassphrase;
const AUTH_PREIMAGE = 9; // ENVELOPE_TYPE_SOROBAN_AUTHORIZATION

/** Pass it as `guardian` to `deployPasskeyAccount`, `rotatePasskey` or `replacePasskey`. */
export type RecoverySigner = Pick<StellarSigner, "address" | "signAuthEntry" | "signTransaction">;

async function recoverySigner(seed: Uint8Array): Promise<RecoverySigner> {
  const { address } = await deviceIdentity(seed);
  const key = await signingKey(seed);
  const pub = strkeyPayload(address)!.bytes;
  const networkId = await sha256(new TextEncoder().encode(NETWORK));
  const sign = async (data: Uint8Array) => new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, await sha256(data) as BufferSource));
  const testnetOnly = (o?: { networkPassphrase?: string }) => {
    if (o?.networkPassphrase !== undefined && o.networkPassphrase !== NETWORK) throw new PrivateError("MAINNET_BLOCKED", "Recovery keys work on Stellar Testnet only. Nothing was signed.");
  };
  const refuse = () => new PrivateError("INVALID_INPUT", "A recovery key only approves its own passkey account. Nothing was signed.");
  return {
    address,
    async signAuthEntry(preimage, o) {
      testnetOnly(o);
      const b = fromB64(preimage);
      if (b.length < 36 || !bytesEqual(b.subarray(0, 4), new XdrWriter().u32(AUTH_PREIMAGE).bytes()) || !bytesEqual(b.subarray(4, 36), networkId)) throw refuse();
      return toB64(await sign(b));
    },
    async signTransaction(xdr, o) {
      testnetOnly(o);
      const b = fromB64(xdr);
      let ok = false;
      try {
        const { source, func } = readInvokeEnvelope(b);
        ok = source === address && func.kind === "invoke" && func.call.fn === "rotate_passkey" && b.subarray(-4).every((x) => x === 0);
      } catch { ok = false; }
      if (!ok) throw refuse();
      const body = b.subarray(0, -4); // envelope type and transaction, without the empty signature list
      const signature = await sign(concat(networkId, body));
      return toB64(concat(body, new XdrWriter().u32(1).fixed(pub.subarray(28), 4).u32(64).bytes(), signature));
    },
  };
}

/**
 * Makes a recovery key and its encrypted backup file. Have the user save the
 * file before creating the account: without it a lost passkey can't be
 * replaced, and nobody else has a copy.
 */
export async function createRecoveryKey(passphrase: string): Promise<{ signer: RecoverySigner; backup: Blob }> {
  const seed = newDeviceSeed();
  try {
    const signer = await recoverySigner(seed);
    const text = await encryptBackup({
      owner: signer.address, wallet: signer.address, keySource: "recovery-key", deviceSeed: toB64(seed), databaseKey: "", createdAt: new Date().toISOString(),
    }, passphrase, { networkPassphrase: NETWORK, purpose: "recovery-key" });
    return { signer, backup: new Blob([text], { type: "application/json" }) };
  } finally { seed.fill(0); }
}

/** Opens a recovery key from its backup file, for this page only. */
export async function openRecoveryKey(file: Blob | string, passphrase: string): Promise<RecoverySigner> {
  const payload = await decryptBackup(typeof file === "string" ? file : await file.text(), passphrase, { networkPassphrase: NETWORK, purposes: ["recovery-key"] });
  if (payload.keySource !== "recovery-key" || !payload.deviceSeed) throw new PrivateError("INVALID_INPUT", "This file isn't a recovery key.");
  const seed = fromB64(payload.deviceSeed);
  try {
    const signer = await recoverySigner(seed);
    if (signer.address !== payload.owner) throw new PrivateError("INVALID_INPUT", "The recovery key file is inconsistent.");
    return signer;
  } finally { seed.fill(0); }
}

/**
 * The network only accepts a guardian whose account exists, and it pays the
 * fee if it ever replaces the passkey. On Testnet, Friendbot creates it (test
 * XLM). Friendbot sees the new address and this device's IP address. Does
 * nothing when the account exists.
 */
export async function activateRecoveryKey(address: string, o: { rpc: Rpc; friendbotUrl?: string; fetch?: typeof fetch }): Promise<void> {
  if (await accountSequence(o.rpc, address) !== null) return;
  const url = new URL(o.friendbotUrl ?? "https://friendbot.stellar.org/");
  url.searchParams.set("addr", address);
  try { await (o.fetch ?? globalThis.fetch)(url.href, { credentials: "omit", referrerPolicy: "no-referrer" }); } catch { /* the ledger decides below */ }
  for (let i = 0; i < 15; i++) {
    if (await accountSequence(o.rpc, address) !== null) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new PrivateError("NETWORK", "Stellar Testnet didn't create the recovery key's account. Nothing else was done; try again.");
}
