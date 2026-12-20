/**
 * Payment proofs: upstream's selective disclosure (selectiveDisclosure_1 to _4,
 * docs/src/disclosure.md at 95f1e45), with no cryptography of our own.
 *
 * A proof shows that its maker owns the notes and what they are worth, bound
 * to one auditor, purpose and request. It can only be made by the recipient of
 * a payment: the sender doesn't hold the new note's key.
 */
import { fromBaseUnits } from "./amounts.js";
import { PrivateError } from "./errors.js";
import type { PaymentProof, PaymentProofReport, PrivateAsset, ProofRequest } from "./types.js";

export const MAX_PROOF_PAYMENTS = 4;

/** sha256 of each circuit's verifying key: sdk/native/src/zk/disclosure/mod.rs `canonical_vk_hash` at 95f1e45. */
export const DISCLOSURE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  selectiveDisclosure_1: "0x2a42364021aec5cf50ad9e4208ab46e030e291265034858db1b1b5722595a3f6",
  selectiveDisclosure_2: "0xbbe01e47a2d541a63c27385c1d7fdf190c24b86aa5d66764d6fd9e1b2432cab6",
  selectiveDisclosure_3: "0x83b8ede8385f79021514606e889da1aab2afcaf8fc347b0981bb9ec0ea790e98",
  selectiveDisclosure_4: "0x43b20ff4c51c2c6a665b70f1e7daddd1f1a953d3475cd6ff0de3c621c8de2bba",
});

const label = (v: unknown, name: string): string => {
  if (typeof v !== "string" || v.trim().length < 2 || v.length > 120 || /[\u0000-\u001f\u007f]/.test(v)) throw new PrivateError("INVALID_INPUT", `Enter the ${name} (2 to 120 characters).`);
  return v.trim();
};

export function checkProofRequest(o: ProofRequest): { auditor: string; purpose: string; request: string; identityHex: string } {
  const auditor = label(o.auditor, "auditor's name"), purpose = label(o.purpose, "purpose");
  const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  // 31 bytes always fit the proof system's field.
  const request = (o.request ?? `0x${hex(crypto.getRandomValues(new Uint8Array(31)))}`).toLowerCase();
  if (!/^0x[0-9a-f]{1,62}$/.test(request)) throw new PrivateError("INVALID_INPUT", "The auditor's request code must be 0x and up to 62 hex digits.");
  return { auditor, purpose, request: `0x${request.slice(2).padStart(64, "0")}`, identityHex: `0x${hex(new TextEncoder().encode(auditor))}` };
}

export interface ParsedProof {
  asset: PrivateAsset; receipt: Record<string, unknown>; vkHash: string;
  auditor: string; purpose: string; request: string; notes: string[]; amounts: bigint[];
}

/** Checks the shape, the pinned circuit and the pool before anything is verified. */
export function parsePaymentProof(input: PaymentProof | string, pools: Partial<Record<PrivateAsset, string>>): ParsedProof {
  const bad = (cause?: unknown) => new PrivateError("INVALID_INPUT", "This isn't a StealthBridge payment proof, or it is damaged.", { cause });
  try {
    if (typeof input === "string" && input.length > 100_000) throw bad();
    const p = (typeof input === "string" ? JSON.parse(input) : input) as PaymentProof;
    if (p.v !== 1 || p.type !== "stealthbridge-payment-proof") throw bad();
    const { circuit, context, publicInputs } = p.receipt as {
      circuit: { name: string; nNotes: number }; context: Record<string, string>; publicInputs: { noteCommitments: string[]; amounts: string[]; nullifiers: string[]; roots: string[] };
    };
    const vkHash = Object.hasOwn(DISCLOSURE_KEYS, circuit.name) ? DISCLOSURE_KEYS[circuit.name] : undefined;
    const asset = (Object.entries(pools) as Array<[PrivateAsset, string]>).find(([, id]) => id === context.poolAddress)?.[0];
    const n = circuit.nNotes;
    if (!vkHash || !asset || asset !== p.asset || circuit.name !== `selectiveDisclosure_${n}`) throw bad();
    if ([publicInputs.noteCommitments, publicInputs.amounts, publicInputs.nullifiers, publicInputs.roots].some((x) => !Array.isArray(x) || x.length !== n)) throw bad();
    if (!publicInputs.amounts.every((a) => /^\d{1,39}$/.test(a))) throw bad();
    return {
      asset, receipt: p.receipt, vkHash, auditor: label(context.authorityLabel, "auditor"), purpose: label(context.purpose, "purpose"),
      request: String(context.contextNonce), notes: publicInputs.noteCommitments, amounts: publicInputs.amounts.map(BigInt),
    };
  } catch (e) { throw e instanceof PrivateError ? e : bad(e); }
}

export function proofReport(p: ParsedProof, r: { contextValid: boolean; proofValid: boolean; poolStateKnown: boolean; spent: number[] }): PaymentProofReport {
  return {
    valid: r.contextValid && r.proofValid && r.poolStateKnown,
    proofValid: r.proofValid, contextValid: r.contextValid, poolStateKnown: r.poolStateKnown,
    asset: p.asset, auditor: p.auditor, purpose: p.purpose, request: p.request,
    payments: p.notes.map((id, i) => ({ id, amount: fromBaseUnits(p.amounts[i]!), spent: r.spent.includes(i) })),
    total: fromBaseUnits(p.amounts.reduce((a, b) => a + b, 0n)),
  };
}
