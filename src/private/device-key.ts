/**
 * Shielded identity for wallets that cannot sign SEP-53 messages (Albedo,
 * Rabet, Ledger, Trezor, and any wallet whose signature fails verification).
 *
 * Upstream derives shielded keys only from the note owner's own SEP-53
 * signature and checks it against the owner's G… key. So the device holds an
 * Ed25519 seed whose G… address owns the notes; the connected wallet still
 * signs and pays for deposits, and receives withdrawals. The seed is sealed at
 * rest (keystore.ts) and must be backed up: losing it loses the notes.
 */
import { encodeAccountAddress } from "../wallet.js";
import { sep53Digest, toBase64 } from "./sep53.js";

const PKCS8_ED25519_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

/** A key held on this device, as a signer. */
export interface DeviceIdentity {
  /** G… address that owns the notes. */
  readonly address: string;
  /** SEP-53 signature, base64, as a wallet would return it. */
  signMessage(message: string): Promise<string>;
}

function pkcs8(seed: Uint8Array): Uint8Array {
  if (seed.length !== 32) throw new Error("Ed25519 seed must be 32 bytes");
  const out = new Uint8Array(48);
  out.set(PKCS8_ED25519_PREFIX);
  out.set(seed, 16);
  return out;
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export function newDeviceSeed(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

/** A seed as a non-extractable Ed25519 signing key. */
export async function signingKey(seed: Uint8Array): Promise<CryptoKey> {
  const der = pkcs8(seed);
  try { return await crypto.subtle.importKey("pkcs8", der as BufferSource, { name: "Ed25519" }, false, ["sign"]); } finally { der.fill(0); }
}

/**
 * Import a seed as a non-extractable signing key. The public key is read once
 * from a short-lived extractable import, then that copy is dropped.
 */
export async function deviceIdentity(seed: Uint8Array): Promise<DeviceIdentity> {
  const der = pkcs8(seed);
  const jwk = await crypto.subtle.exportKey("jwk",
    await crypto.subtle.importKey("pkcs8", der as BufferSource, { name: "Ed25519" }, true, ["sign"]));
  const address = encodeAccountAddress(fromBase64Url(jwk.x ?? ""));
  if (!address) throw new Error("could not derive the device account address");
  der.fill(0);
  const signing = await signingKey(seed);
  return {
    address,
    async signMessage(message: string): Promise<string> {
      const sig = await crypto.subtle.sign({ name: "Ed25519" }, signing, (await sep53Digest(message)) as BufferSource);
      return toBase64(new Uint8Array(sig));
    },
  };
}
