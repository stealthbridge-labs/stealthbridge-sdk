/**
 * SEP-53 message signing as Stellar Private Payments uses it to derive
 * shielded keys. Mirrors upstream `sdk/native/src/zk/encryption.rs`
 * (`key_derivation_message`, `sep53_payload`, `verify_owner_signature`) and
 * `sdk/web/src/signer.rs` (`wallet_message_signature_to_bytes`) at the pinned
 * release (0.5.0, 95f1e45), so the same account derives the same keys in every SEP-53 wallet.
 */
import { strkeyPayload } from "../wallet.js";

const SEP53_PREFIX = "Stellar Signed Message:\n";
const KEY_DERIVATION_WARNING =
  "WARNING: signing this gives full control of your private funds. Only sign in the Stellar Private Payments app or CLI.";

const NETWORK_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["Public Global Stellar Network ; September 2015", "Mainnet"],
  ["Test SDF Network ; September 2015", "Testnet"],
];

/**
 * The message a wallet signs to derive shielded keys for a deployment's
 * `kdf_domain` on one network (upstream 0.5.0 binds keys to the network, #843).
 */
export function keyDerivationMessage(kdfDomain: string, networkPassphrase: string): string {
  const named = NETWORK_NAMES.find(([p]) => p === networkPassphrase);
  const network = named ? `${named[1]} (${networkPassphrase})` : networkPassphrase;
  return `Privacy Pool Key Derivation [v1] (${kdfDomain.trim()}) on ${network}\n${KEY_DERIVATION_WARNING}`;
}

const utf8 = new TextEncoder();

/** Bytes a SEP-53 wallet hashes: the prefix followed by the UTF-8 message. */
export function sep53Payload(message: string): Uint8Array {
  return utf8.encode(SEP53_PREFIX + message);
}

/** SHA-256 of {@link sep53Payload}: what the Ed25519 key actually signs. */
export async function sep53Digest(message: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", sep53Payload(message) as BufferSource));
}

/**
 * Decode a wallet's signMessage result. Varial, xBull and LOBSTR return base64;
 * Bitget returns hex. 128 hex characters are also valid base64 (96 bytes), so
 * the decoding that yields a 64-byte Ed25519 signature wins. The client then
 * hands upstream the signature re-encoded as base64, which it always reads
 * correctly.
 */
export function decodeWalletSignature(signature: string): Uint8Array | null {
  const trimmed = signature.trim();
  let b64: Uint8Array | null = null;
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) && trimmed.length % 4 === 0) {
    try { b64 = Uint8Array.from(atob(trimmed), (c) => c.charCodeAt(0)); } catch { b64 = null; }
  }
  if (b64?.length === 64) return b64;
  const hex = trimmed.startsWith("0x") ? trimmed.slice(2) : trimmed;
  if (hex.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(hex)) {
    const bytes = Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
    if (bytes.length === 64 || !b64) return bytes;
  }
  return b64;
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/**
 * True when `signature` is `address`'s own SEP-53 Ed25519 signature of
 * `message`. Used at connect time: a wallet that answers signMessage with
 * anything else is not SEP-53 compliant and must not derive shielded keys.
 */
export async function verifySep53(address: string, message: string, signature: Uint8Array): Promise<boolean> {
  const owner = strkeyPayload(address);
  if (owner?.kind !== "G" || signature.length !== 64) return false;
  const key = await crypto.subtle.importKey("raw", owner.bytes as BufferSource, { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "Ed25519" }, key, signature as BufferSource, (await sep53Digest(message)) as BufferSource);
}
