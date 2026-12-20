/** The two classic transactions of an anchor flow: reading its SEP-10 challenge, and paying it. */
import { encodeAccountAddress, strkeyPayload } from "../wallet.js";
import { bytesEqual, concat, fromB64, sha256, XdrReader, XdrWriter } from "../passkey/xdr.js";

const text = (s: string) => new TextEncoder().encode(s);
const ENVELOPE_TX = 2;

const account = (address: string): Uint8Array => {
  const k = strkeyPayload(address);
  if (k?.kind !== "G") throw new TypeError("Expected a G… account");
  return k.bytes;
};

/** The hash Stellar signs: network id, envelope type, transaction. */
export async function transactionHash(tx: Uint8Array, networkPassphrase: string): Promise<Uint8Array> {
  return sha256(concat(await sha256(text(networkPassphrase)), new XdrWriter().u32(ENVELOPE_TX).bytes(), tx));
}

function readSource(r: XdrReader): string {
  if (r.u32() !== 0) throw new RangeError("Unexpected muxed account");
  return encodeAccountAddress(r.fixed(32))!;
}

export interface ChallengeRules {
  networkPassphrase: string; signingKey: string; homeDomain: string; webAuthDomain: string; account: string; now: number;
}

/**
 * Why this isn't a safe SEP-10 challenge to sign, or null when it is. A
 * challenge can never run on Stellar (sequence 0, only data entries), comes
 * from the anchor's own key, is for this account and this anchor, and is
 * still valid.
 */
export async function challengeProblem(envelope: string, rules: ChallengeRules): Promise<string | null> {
  try {
    const bytes = fromB64(envelope);
    const r = new XdrReader(bytes);
    if (r.u32() !== ENVELOPE_TX) return "it isn't a transaction";
    const start = r.o;
    if (readSource(r) !== rules.signingKey) return "it isn't from the anchor's key";
    r.u32();
    if (r.i64() !== 0n) return "it could run on Stellar";
    if (r.u32() !== 1) return "it has no time limit";
    const min = Number(r.u64()), max = Number(r.u64());
    if (max === 0 || rules.now > max || rules.now < min - 300) return "it has expired or isn't valid yet";
    const memo = r.u32();
    if (memo !== 0) return "it carries a memo we didn't ask for";
    const count = r.u32();
    if (count < 1 || count > 10) return "it has an unexpected number of steps";
    for (let i = 0; i < count; i++) {
      const source = r.bool() ? readSource(r) : null;
      if (r.u32() !== 10) return "it does more than prove the account";
      const name = new TextDecoder().decode(r.opaque(64));
      const value = r.bool() ? r.opaque(64) : null;
      if (i === 0) {
        if (source !== rules.account) return "it is for another account";
        if (name !== `${rules.homeDomain} auth`) return "it is for another service";
        if (value?.length !== 64) return "its random value is missing";
      } else {
        if (source !== rules.signingKey) return "it names someone else";
        if (name === "web_auth_domain" && (!value || new TextDecoder().decode(value) !== rules.webAuthDomain)) return "it is for another sign-in server";
      }
    }
    if (r.u32() !== 0) return "it has an unknown extension";
    const hash = await transactionHash(r.since(start), rules.networkPassphrase);
    const signer = account(rules.signingKey);
    const signatures = r.u32();
    if (signatures !== 1) return "it isn't signed exactly once";
    const hint = r.fixed(4), signature = r.opaque(64);
    r.end();
    if (!bytesEqual(hint, signer.slice(28))) return "it isn't signed by the anchor";
    const key = await crypto.subtle.importKey("raw", signer as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signature as BufferSource, hash as BufferSource) ? null : "it isn't signed by the anchor";
  } catch {
    return "it can't be read";
  }
}

export interface ClassicPayment {
  source: string; sequence: bigint; fee: number; maxTime: number; to: string;
  memo: { type: "text" | "id" | "hash"; value: string } | null;
  asset: { code: string; issuer: string | null }; units: bigint;
}

/** One payment as an unsigned v1 envelope (base64), with the transaction's own bytes for its hash. */
export function encodePayment(p: ClassicPayment): { envelope: Uint8Array; tx: Uint8Array } {
  const w = new XdrWriter().u32(0).fixed(account(p.source), 32).u32(p.fee).i64(p.sequence);
  w.u32(1).u64(0n).u64(BigInt(p.maxTime));
  if (!p.memo) w.u32(0);
  else if (p.memo.type === "text") {
    const b = text(p.memo.value);
    if (b.length > 28) throw new TypeError("Memo text too long");
    w.u32(1).opaque(b);
  } else if (p.memo.type === "id") {
    if (!/^\d{1,20}$/.test(p.memo.value) || BigInt(p.memo.value) > 0xffffffffffffffffn) throw new TypeError("Invalid memo id");
    w.u32(2).u64(BigInt(p.memo.value));
  } else w.u32(3).fixed(fromB64(p.memo.value), 32);
  w.u32(1).u32(0).u32(1).u32(0).fixed(account(p.to), 32); // one operation: PAYMENT from the source
  if (p.asset.issuer === null) w.u32(0);
  else {
    const code = text(p.asset.code);
    if (!/^[A-Za-z0-9]{1,12}$/.test(p.asset.code)) throw new TypeError("Invalid asset code");
    const size = code.length <= 4 ? 4 : 12;
    const padded = new Uint8Array(size);
    padded.set(code);
    w.u32(size === 4 ? 1 : 2).fixed(padded, size).u32(0).fixed(account(p.asset.issuer), 32);
  }
  w.i64(p.units).u32(0);
  const tx = w.bytes();
  return { tx, envelope: concat(new XdrWriter().u32(ENVELOPE_TX).bytes(), tx, new XdrWriter().u32(0).bytes()) };
}

/** Whether a wallet returned the same transaction we gave it, only with signatures added. */
export function sameTransaction(signed: string, tx: Uint8Array): boolean {
  try {
    const b = fromB64(signed);
    return new XdrReader(b).u32() === ENVELOPE_TX && bytesEqual(b.slice(4, 4 + tx.length), tx) && b.length > tx.length + 8;
  } catch { return false; }
}
