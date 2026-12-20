/**
 * Payments that were signed and may have reached Stellar, but whose result
 * this device hasn't seen. Written down before the transaction is sent, so a
 * lost connection or a closed page can't lead to paying twice.
 */
import { openSecret, sealSecret, type KeyStore } from "./keystore.js";
import { exclusive } from "./lock.js";
import { concat, fromB64, sha256, toHex } from "../passkey/xdr.js";
import type { DecimalAmount, PaymentKind, PrivateAsset } from "./types.js";

export interface PendingPayment {
  hash: string;
  kind: PaymentKind;
  asset: PrivateAsset;
  amount: DecimalAmount;
  counterparty?: string;
  /** The relay channel that signed it, for a hidden sender. */
  channel?: string;
  at: string;
  /** False for a step that only prepares the payment (joining notes). */
  last: boolean;
  /** Close time (Unix seconds) of the ledger at which the network was first seen without it. */
  missingSince?: number;
}

/**
 * How long the network must go without the transaction, in its own ledger
 * time, before it counts as never arrived. Upstream's transactions have no
 * time limit, but a node drops one it couldn't include after a few ledgers.
 */
export const MISSING_AFTER = 300;

/** The hash of a signed v1 transaction envelope, or null when it isn't one. */
export async function signedTransactionHash(envelope: string, networkPassphrase: string): Promise<string | null> {
  let b: Uint8Array;
  try { b = fromB64(envelope); } catch { return null; }
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 80 || view.getUint32(0) !== 2) return null; // ENVELOPE_TYPE_TX
  // The envelope ends with its signatures: a count, then hint and 64-byte signature each.
  for (let n = 1; n <= 20; n++) {
    const end = b.length - 4 - 72 * n;
    if (end < 8) return null;
    if (view.getUint32(end) !== n || view.getUint32(end + 8) !== 64) continue;
    return toHex(await sha256(concat(await sha256(new TextEncoder().encode(networkPassphrase)), b.subarray(0, end))));
  }
  return null;
}

const key = (owner: string) => `pending:${owner}`;

export async function loadPending(store: KeyStore, owner: string): Promise<PendingPayment[]> {
  const raw = await openSecret(store, key(owner));
  return raw ? JSON.parse(new TextDecoder().decode(raw)) as PendingPayment[] : [];
}

export function updatePending(store: KeyStore, owner: string, change: (list: PendingPayment[]) => PendingPayment[]): Promise<void> {
  return exclusive(key(owner), async () => {
    await sealSecret(store, key(owner), new TextEncoder().encode(JSON.stringify(change(await loadPending(store, owner)))));
  });
}
