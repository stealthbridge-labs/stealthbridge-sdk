/** A Stellar account whose key is in the key file, as the SDK's signer. Never signs for mainnet. */
import { deviceIdentity, newDeviceSeed, signingKey } from "../device-key.js";
import { PrivateError } from "../errors.js";
import { openSecret, sealSecret, type KeyStore } from "../keystore.js";
import { sep53Digest } from "../sep53.js";
import type { StellarSigner } from "../types.js";
import { strkeyPayload } from "../../wallet.js";

const TESTNET = "Test SDF Network ; September 2015";
const PUBLIC = "Public Global Stellar Network ; September 2015";
/** `networkPassphrase`: the one network this account signs for. Default: Testnet. Only a local test network needs another. */
export interface AccountOptions { networkPassphrase?: string }
const SEED = "account:stellar-seed";
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const bytes = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(b)));
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));

/** The seed in an S… secret key. Its checksum is checked; the key itself never appears in an error. */
export function seedFromSecretKey(secret: string): Uint8Array {
  const bad = () => new PrivateError("INVALID_INPUT", "That isn't a Stellar secret key (S…).");
  const s = secret.trim();
  if (!/^S[A-Z2-7]{55}$/.test(s)) throw bad();
  const out = new Uint8Array(35);
  let acc = 0, bits = 0, n = 0;
  for (const c of s) { acc = ((acc << 5) | B32.indexOf(c)) & 0xfff; bits += 5; if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 255; } }
  let crc = 0;
  for (const b of out.subarray(0, 33)) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  if (out[0] !== 0x90 || out[33] !== (crc & 255) || out[34] !== crc >> 8) { out.fill(0); throw bad(); }
  try { return out.slice(1, 33); } finally { out.fill(0); }
}

async function signerOf(seed: Uint8Array, network = TESTNET): Promise<StellarSigner> {
  if (network === PUBLIC) throw new PrivateError("MAINNET_BLOCKED", "Private payments run on Stellar Testnet only.");
  const { address } = await deviceIdentity(seed);
  const key = await signingKey(seed);
  const sign = async (digest: Uint8Array) => new Uint8Array(await crypto.subtle.sign("Ed25519", key, bytes(digest)));
  const networkId = await sha256(new TextEncoder().encode(network));
  const only = (passphrase: string) => { if (passphrase !== network) throw new PrivateError("INVALID_INPUT", "This account doesn't sign for that network. Nothing was signed."); };
  return {
    address,
    async signTransaction(xdr, o) {
      only(o.networkPassphrase);
      const envelope = new Uint8Array(Buffer.from(xdr, "base64"));
      const body = envelope.subarray(4, -4);
      // A version 1 envelope (type 2) that nobody signed yet.
      if (envelope.length < 60 || Buffer.compare(envelope.subarray(0, 4), Uint8Array.of(0, 0, 0, 2)) !== 0 || envelope.subarray(-4).some((b) => b !== 0)) {
        throw new PrivateError("INVALID_INPUT", "Only an unsigned Stellar transaction can be signed here.");
      }
      const signature = await sign(await sha256(join(networkId, envelope.subarray(0, 4), body)));
      return Buffer.from(join(envelope.subarray(0, -4), Uint8Array.of(0, 0, 0, 1), strkeyPayload(address)!.bytes.slice(-4), Uint8Array.of(0, 0, 0, 64), signature)).toString("base64");
    },
    async signAuthEntry(preimage, o) {
      only(o.networkPassphrase);
      const b = new Uint8Array(Buffer.from(preimage, "base64"));
      // HashIdPreimage::SorobanAuthorization for this network, nothing else.
      if (Buffer.compare(b.subarray(0, 36), join(Uint8Array.of(0, 0, 0, 9), networkId)) !== 0) throw new PrivateError("INVALID_INPUT", "Not an authorisation for this network. Nothing was signed.");
      return Buffer.from(await sign(await sha256(b))).toString("base64");
    },
    async signMessage(message) { return Buffer.from(await sign(await sep53Digest(message))).toString("base64"); },
  };
}

/** Makes the key file's Stellar account, or imports one from its S… key. Refuses when there is one already. */
export async function createAccount(store: KeyStore, secretKey?: string, o: AccountOptions = {}): Promise<StellarSigner> {
  if (await openSecret(store, SEED)) throw new PrivateError("INVALID_INPUT", "This key file already has an account. Nothing was changed.");
  const seed = secretKey === undefined ? newDeviceSeed() : seedFromSecretKey(secretKey);
  try { const signer = await signerOf(seed, o.networkPassphrase); await sealSecret(store, SEED, seed); return signer; } finally { seed.fill(0); }
}

/** The key file's Stellar account. */
export async function openAccount(store: KeyStore, o: AccountOptions = {}): Promise<StellarSigner> {
  const seed = await openSecret(store, SEED);
  if (!seed) throw new PrivateError("KEYS_MISSING", "This key file has no account yet. Create one first.");
  try { return await signerOf(seed, o.networkPassphrase); } finally { seed.fill(0); }
}
