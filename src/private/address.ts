import { canonicalStellarAccountAddress } from "../wallet.js";
import { PrivateError } from "./errors.js";

/**
 * Shielded address text: `sbz1:<note public key hex>:<encryption public key hex>`.
 * Upstream has no string form; its transfer takes the two keys (`transferToKeys`)
 * or a G… account listed in the public key registry (`transfer`).
 */
const PREFIX = "sbz1:";

/** The `sbz1:…` address for a pair of public shielded keys (hex). */
export function formatShieldedAddress(notePublicKey: string, encryptionPublicKey: string): string {
  return `${PREFIX}${strip(notePublicKey)}:${strip(encryptionPublicKey)}`;
}

function strip(hex: string): string {
  return (hex.startsWith("0x") ? hex.slice(2) : hex).toLowerCase();
}

/** Someone to pay: a Stellar account or shielded keys. */
export type Recipient =
  | { kind: "account"; address: string }
  | { kind: "keys"; notePublicKey: string; encryptionPublicKey: string };

/** Reads a private address (`sbz1:…`) or a Stellar account (`G…`). Throws `INVALID_INPUT`. */
export function parseRecipient(to: string): Recipient {
  const text = to.trim();
  if (text.startsWith(PREFIX)) {
    const [note, enc] = text.slice(PREFIX.length).split(":");
    if (note && enc && /^[0-9a-f]{64}$/.test(note) && /^[0-9a-f]{64,4096}$/.test(enc) && enc.length % 2 === 0) {
      return { kind: "keys", notePublicKey: note, encryptionPublicKey: enc };
    }
    throw new PrivateError("INVALID_INPUT", "This private address is damaged. Ask the recipient to share it again.");
  }
  const account = canonicalStellarAccountAddress(text);
  if (account) return { kind: "account", address: account };
  throw new PrivateError("INVALID_INPUT", "Enter a private address (sbz1:…) or a Stellar account (G…).");
}
