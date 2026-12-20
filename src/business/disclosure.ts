/**
 * Showing chosen payments to an auditor. A disclosure is a file the business
 * hands over; it holds only what was chosen. Two kinds of content, never mixed:
 *
 * - `records`: what the business wrote down about payouts it made. The ledger
 *   confirms that each transaction happened, NOT its recipient or amount.
 * - `proofs`: payments someone RECEIVED, proved with upstream's selective
 *   disclosure (`PrivateClient.provePayments`). The recipient of a payout can
 *   give you one to back up your record of it.
 *
 * Nothing can take back what was shared. Nothing later is shared by it either,
 * except that a proof's holder can see when those exact notes are spent.
 */
import { PrivateError } from "../private/errors.js";
import type { DecimalAmount, PaymentProof, PrivateAsset } from "../private/types.js";
import type { Payout } from "./payouts.js";

/** A payment as an auditor sees it. */
export interface DisclosedPayout {
  id: string; recipient: string; asset: PrivateAsset; amount: DecimalAmount; reference: string;
  requestedBy: string; approvedBy: string; approvedAt: number; txHash: string; ledger: number;
}
/** The file an auditor receives. */
export interface Disclosure {
  v: 1; type: "stealthbridge-disclosure"; id: string; organization: string; auditor: string; purpose: string; createdAt: string;
  records: DisclosedPayout[]; proofs: PaymentProof[];
}

/** Payouts that can be disclosed, newest first: paid ones, optionally within unix-second bounds. */
export function disclosablePayouts(payouts: Payout[], range: { from?: number; to?: number } = {}): Payout[] {
  return payouts.filter((p) => p.status === "sent" && p.decidedAt !== null && p.decidedAt >= (range.from ?? 0) && p.decidedAt <= (range.to ?? Infinity));
}

/** Makes the file an organisation gives an auditor, with only the payments and proofs given. */
export function createDisclosure(o: { organization: string; auditor: string; purpose: string; payouts?: Payout[]; proofs?: PaymentProof[] }): Disclosure {
  const records = (o.payouts ?? []).map((p): DisclosedPayout => {
    if (p.status !== "sent" || !p.txHash || !p.ledger || !p.decidedBy || !p.decidedAt) throw new PrivateError("INVALID_INPUT", "Only payouts that were sent can be shown to an auditor.");
    return { id: p.id, recipient: p.recipient, asset: p.asset, amount: p.amount, reference: p.reference, requestedBy: p.requestedBy, approvedBy: p.decidedBy, approvedAt: p.decidedAt, txHash: p.txHash, ledger: p.ledger };
  });
  const proofs = o.proofs ?? [];
  if (records.length + proofs.length === 0) throw new PrivateError("INVALID_INPUT", "Choose at least one payment.");
  const text = (v: string) => { const t = v.trim(); if (t.length < 2 || t.length > 120) throw new PrivateError("INVALID_INPUT", "Enter the organisation, the auditor and the purpose (2 to 120 characters)."); return t; };
  return { v: 1, type: "stealthbridge-disclosure", id: crypto.randomUUID(), organization: text(o.organization), auditor: text(o.auditor), purpose: text(o.purpose), createdAt: new Date().toISOString(), records, proofs };
}

/** Read a disclosure file. Checks its shape only: verify each proof with `PrivateClient.verifyPaymentProof`. */
export function readDisclosure(text: string): Disclosure {
  const bad = () => new PrivateError("INVALID_INPUT", "This isn't a StealthBridge disclosure file, or it is damaged.");
  if (text.length > 5_000_000) throw bad();
  let d: Disclosure;
  try { d = JSON.parse(text) as Disclosure; } catch { throw bad(); }
  const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max;
  if (!d || d.v !== 1 || d.type !== "stealthbridge-disclosure" || !Array.isArray(d.records) || !Array.isArray(d.proofs)
    || ![d.id, d.organization, d.auditor, d.purpose, d.createdAt].every((v) => str(v, 120))
    || !d.records.every((r) => r && ["EURC", "USDC", "XLM"].includes(r.asset) && str(r.id, 36) && str(r.recipient, 4300) && str(r.amount, 30) && /^\d+(\.\d+)?$/.test(r.amount) && str(r.reference, 280)
      && str(r.requestedBy, 56) && str(r.approvedBy, 56) && Number.isSafeInteger(r.approvedAt) && Number.isSafeInteger(r.ledger) && /^[0-9a-f]{64}$/.test(r.txHash))
    || !d.proofs.every((p) => p && p.v === 1 && p.type === "stealthbridge-payment-proof")) throw bad();
  return d;
}
