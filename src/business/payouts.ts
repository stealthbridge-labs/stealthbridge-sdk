/**
 * Business payouts. One member asks, another approves, and the approver's own
 * browser proves and sends the private payment from the approver's private
 * balance. StealthBridge's service stores the request (it can read recipient
 * and amount, unlike the ledger), the decision and the public transaction
 * hash. It never gets a key or a proof.
 */
import { parseRecipient } from "../private/address.js";
import { fromBaseUnits, toBaseUnits } from "../private/amounts.js";
import { isPrivateError, PaymentUnconfirmedError, PrivateError } from "../private/errors.js";
import type { DecimalAmount, PrivateAsset, PrivateClient, Receipt, SpendOptions } from "../private/types.js";
import { canonicalStellarAccountAddress } from "../wallet.js";

/** Where a payout stands. `sent` means the ledger shows its transaction. */
export type PayoutStatus = "pending" | "approved" | "rejected" | "cancelled" | "submitted" | "sent" | "failed" | "expired";
/** A member's role in the organisation. */
export type PayoutRole = "owner" | "admin" | "operator" | "approver" | "viewer";
/** A payout request as the service has it. The service sees who and how much; the ledger doesn't. */
export interface Payout {
  id: string; batchId: string | null; recipient: string; asset: PrivateAsset; amount: DecimalAmount; reference: string;
  /** `sent` means the ledger shows the transaction succeeding on the asset's pool. It can't show recipient or amount. */
  status: PayoutStatus;
  requestedBy: string; createdAt: number; expiresAt: number; decidedBy: string | null; decidedAt: number | null;
  txHash: string | null; ledger: number | null; failure: string | null;
}
/** A payout to ask for. */
export interface NewPayout { id?: string; recipient: string; asset: PrivateAsset; amount: DecimalAmount; reference?: string }

/** StealthBridge's service refused, didn't answer, or answered something unexpected. */
export class BusinessApiError extends PrivateError {
  override readonly name = "BusinessApiError";
  readonly status: number;
  constructor(status: number, message: string, options?: { cause?: unknown }) { super("SERVICE", message, options); this.status = status; }
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const STATUSES = new Set(["pending", "approved", "rejected", "cancelled", "submitted", "sent", "failed", "expired"]);
const ROLES = new Set(["owner", "admin", "operator", "approver", "viewer"]);
const ASSETS = new Set(["EURC", "USDC", "XLM"]);
/** Most payouts the service accepts in one request. */
export const MAX_PAYOUT_BATCH = 50;
const FIELDS = ["id", "batch_id", "recipient", "asset", "amount", "reference", "status", "requested_by", "created_at_unix", "expires_at_unix",
  "decided_by", "decided_at_unix", "tx_hash", "ledger", "failure"];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const account = (v: unknown): v is string => typeof v === "string" && canonicalStellarAccountAddress(v) === v;
const unix = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const orNull = (v: unknown, ok: (v: unknown) => boolean) => v === null || ok(v);

function readPayout(v: unknown): Payout | null {
  if (!isObj(v) || Object.keys(v).length !== FIELDS.length || !FIELDS.every((k) => Object.hasOwn(v, k))) return null;
  try { parseRecipient(String(v.recipient)); } catch { return null; }
  if (!UUID.test(String(v.id)) || !orNull(v.batch_id, (x) => UUID.test(String(x))) || typeof v.recipient !== "string" || !ASSETS.has(String(v.asset))
    || typeof v.amount !== "string" || !/^[1-9]\d{0,18}$/.test(v.amount) || typeof v.reference !== "string" || v.reference.length > 280
    || !STATUSES.has(String(v.status)) || !account(v.requested_by) || !unix(v.created_at_unix) || !unix(v.expires_at_unix)
    || !orNull(v.decided_by, account) || !orNull(v.decided_at_unix, unix) || !orNull(v.tx_hash, (x) => HASH.test(String(x)))
    || !orNull(v.ledger, unix) || !orNull(v.failure, (x) => typeof x === "string" && x.length <= 32)) return null;
  if (v.status === "sent" && (v.tx_hash === null || v.ledger === null)) return null;
  return {
    id: String(v.id), batchId: v.batch_id as string | null, recipient: v.recipient, asset: v.asset as PrivateAsset, amount: fromBaseUnits(BigInt(v.amount)),
    reference: v.reference, status: v.status as PayoutStatus, requestedBy: v.requested_by, createdAt: v.created_at_unix, expiresAt: v.expires_at_unix,
    decidedBy: v.decided_by as string | null, decidedAt: v.decided_at_unix as number | null, txHash: v.tx_hash as string | null,
    ledger: v.ledger as number | null, failure: v.failure as string | null,
  };
}

/** The service's answer as payouts, or null when anything about it is unexpected. */
export function readPayoutList(data: unknown, organizationId: string): { role: PayoutRole | null; payouts: Payout[] } | null {
  if (!isObj(data) || data.schema_version !== 1 || data.organization_id !== organizationId || !Array.isArray(data.items) || data.items.length > 200) return null;
  if (data.your_role !== undefined && !ROLES.has(String(data.your_role))) return null;
  const payouts = data.items.map(readPayout);
  if (payouts.some((p) => p === null) || new Set(payouts.map((p) => p!.id)).size !== payouts.length) return null;
  return { role: (data.your_role as PayoutRole | undefined) ?? null, payouts: payouts as Payout[] };
}

/** Checks one request row; used before sending and for a CSV preview. Throws `INVALID_INPUT`. */
export function checkNewPayout(p: NewPayout): { id: string; recipient: string; asset: PrivateAsset; amount: string; reference: string } {
  const to = parseRecipient(p.recipient);
  const recipient = to.kind === "account" ? to.address : p.recipient.trim();
  if (!ASSETS.has(p.asset)) throw new PrivateError("INVALID_INPUT", "Choose EURC, USDC or XLM.");
  const units = toBaseUnits(p.amount);
  if (units > 9_223_372_036_854_775_807n) throw new PrivateError("INVALID_INPUT", "This amount is too large.");
  const reference = (p.reference ?? "").trim();
  if ([...reference].length > 140 || /[\u0000-\u001f\u007f-\u009f]/.test(reference)) throw new PrivateError("INVALID_INPUT", "Use a reference of up to 140 plain characters.");
  const id = p.id ?? crypto.randomUUID();
  if (!UUID.test(id)) throw new PrivateError("INVALID_INPUT", "The payout id must be a UUID.");
  return { id, recipient, asset: p.asset, amount: String(units), reference };
}

/** Payout requests of an organisation. Deciding one pays nothing: paying happens in the approver's own client. */
export interface PayoutsClient {
  /** The latest payouts, and your role in the organisation. */
  list(organizationId: string, signal?: AbortSignal): Promise<{ role: PayoutRole | null; payouts: Payout[] }>;
  /** Ask for payouts. More than 50 are sent in groups under one batch id; give rows an `id` to retry safely. */
  create(organizationId: string, items: NewPayout[]): Promise<Payout[]>;
  /** Approve requests someone else made. You then pay them from your own private balance. */
  approve(organizationId: string, ids: string[]): Promise<Payout[]>;
  /** Reject requests someone else made. */
  reject(organizationId: string, ids: string[]): Promise<Payout[]>;
  /** Cancel requests that nobody has paid yet. */
  cancel(organizationId: string, ids: string[]): Promise<Payout[]>;
  /**
   * Claim an approved payout for this device for ten minutes, before paying it.
   * Another device is refused with `PAYOUT_BEING_PAID`; `claim` is 64 hex
   * characters the device keeps, so it can claim again after a crash.
   */
  claim(organizationId: string, id: string, claim: string): Promise<Payout>;
  /** Name the transaction that paid an approved payout. The service then looks for it on the ledger. */
  recordTransaction(organizationId: string, id: string, txHash: string): Promise<Payout>;
}

const MESSAGES: Record<number, string> = {
  400: "The service didn't accept this request. Nothing was changed.",
  401: "Your session expired. Sign in again.",
  403: "Your role can't do this, or it is your own request: someone else has to decide it.",
  409: "This changed meanwhile or was already done. Refresh the list.",
  429: "Too many requests. Wait a moment and try again.",
};

/** `url`: your server's signed proxy of the backend's `/v1/business/payouts`. Called with the session cookie, same origin. */
export function createPayoutsClient(o: { url?: string; fetch?: typeof fetch } = {}): PayoutsClient {
  const url = o.url ?? "/api/business/payouts";
  const doFetch: typeof fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
  async function call(organizationId: string, query: string, init: RequestInit): Promise<{ role: PayoutRole | null; payouts: Payout[] }> {
    if (!UUID.test(organizationId)) throw new PrivateError("INVALID_INPUT", "Choose an organisation.");
    let res: Response;
    try { res = await doFetch(url + query, { cache: "no-store", credentials: "same-origin", ...init }); } catch (cause) {
      throw new BusinessApiError(0, "StealthBridge's service couldn't be reached. Refresh the list before trying again.", { cause });
    }
    if (res.status === 409 && ((await res.clone().json().catch(() => null)) as { code?: unknown } | null)?.code === "PAYOUT_BEING_PAID") {
      throw new PrivateError("PAYOUT_BEING_PAID", "This payout is already being paid from another device. Nothing was sent.");
    }
    if (!res.ok) throw new BusinessApiError(res.status, MESSAGES[res.status] ?? "StealthBridge's service didn't answer. Refresh the list before trying again.");
    const out = readPayoutList(await res.json().catch(() => null), organizationId);
    if (!out) throw new BusinessApiError(502, "The service's answer couldn't be verified. Refresh the list.");
    return out;
  }
  const act = async (organizationId: string, body: Record<string, unknown>, ids: string[]): Promise<Payout[]> => {
    if (ids.length === 0 || !ids.every((id) => UUID.test(id))) throw new PrivateError("INVALID_INPUT", "Choose at least one payout.");
    const { payouts } = await call(organizationId, "", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, organization_id: organizationId }) });
    if (payouts.length !== ids.length || !payouts.every((p) => ids.includes(p.id))) throw new BusinessApiError(502, "The service's answer couldn't be verified. Refresh the list.");
    return payouts;
  };
  const many = async (organizationId: string, action: string, ids: string[]) => {
    const unique = [...new Set(ids)], out: Payout[] = [];
    if (unique.length === 0) throw new PrivateError("INVALID_INPUT", "Choose at least one payout.");
    for (let i = 0; i < unique.length; i += MAX_PAYOUT_BATCH) {
      const part = unique.slice(i, i + MAX_PAYOUT_BATCH);
      out.push(...await act(organizationId, { action, ids: part }, part));
    }
    return out;
  };
  return {
    list: (organizationId, signal) => call(organizationId, `?organization_id=${encodeURIComponent(organizationId)}`, { method: "GET", ...(signal ? { signal } : {}) }),
    async create(organizationId, items) {
      const rows = items.map(checkNewPayout); // all rows are checked before any is sent
      if (rows.length === 0) throw new PrivateError("INVALID_INPUT", "Add at least one payout.");
      const batch = rows.length > 1 ? { batch_id: crypto.randomUUID() } : {}, out: Payout[] = [];
      for (let i = 0; i < rows.length; i += MAX_PAYOUT_BATCH) {
        const part = rows.slice(i, i + MAX_PAYOUT_BATCH);
        out.push(...await act(organizationId, { action: "create", ...batch, items: part }, part.map((r) => r.id)));
      }
      return out;
    },
    approve: (organizationId, ids) => many(organizationId, "approve", ids),
    reject: (organizationId, ids) => many(organizationId, "reject", ids),
    cancel: (organizationId, ids) => many(organizationId, "cancel", ids),
    async claim(organizationId, id, claim) {
      if (!HASH.test(claim)) throw new PrivateError("INVALID_INPUT", "Not a claim.");
      return (await act(organizationId, { action: "claim", id, claim }, [id]))[0]!;
    },
    async recordTransaction(organizationId, id, txHash) {
      if (!HASH.test(txHash)) throw new PrivateError("INVALID_INPUT", "Not a transaction hash.");
      return (await act(organizationId, { action: "submitted", id, tx_hash: txHash }, [id]))[0]!;
    },
  };
}

// ------------------------------------------------------------------- pay

/** Where this device remembers a payout it started paying: the id and public hash, no recipient or amount. */
export interface PayoutJournal {
  /** The earlier try for this payout, if any. */
  get(key: string): string | null;
  /** Remembers a try before it starts. */
  set(key: string, value: string): void;
  /** Forgets a try that certainly sent nothing. */
  remove(key: string): void }

/** `localStorage`. It must work: without it a crash could lead to paying twice, so `payPayout` refuses. */
export function browserPayoutJournal(storage: Storage = globalThis.localStorage): PayoutJournal {
  return { get: (k) => storage.getItem(k), set: (k, v) => storage.setItem(k, v), remove: (k) => storage.removeItem(k) };
}

export interface PayPayoutOptions extends SpendOptions {
  organizationId: string;
  payouts: PayoutsClient;
  client: Pick<PrivateClient, "sendPrivately">;
  /** The signed-in account. Only the person who approved a payout can pay it. */
  account: string;
  journal?: PayoutJournal;
  /** Set after `PAYOUT_UNCERTAIN`, once the user has checked that the payment didn't leave their private balance. */
  checkedNotSent?: boolean;
}

/**
 * Pay one approved payout privately from the connected private balance, then
 * record the transaction. Safe to call again after a crash or a lost
 * connection: a known transaction is only recorded, never paid again, and an
 * unclear earlier try refuses with `PAYOUT_UNCERTAIN`. Never falls back to a
 * public payment. `receipt` is null when an earlier payment was only recorded.
 */
export async function payPayout(payout: Payout, o: PayPayoutOptions): Promise<{ payout: Payout; receipt: Receipt | null }> {
  const journal = o.journal ?? browserPayoutJournal();
  const key = `stealthbridge:payout:${o.organizationId}:${payout.id}`;
  // The list the app shows may be old: ask again before paying.
  const now = (await o.payouts.list(o.organizationId)).payouts.find((p) => p.id === payout.id);
  if (!now || now.recipient !== payout.recipient || now.amount !== payout.amount || now.asset !== payout.asset) {
    throw new PrivateError("PAYOUT_NOT_PAYABLE", "This payout isn't what you were shown. Refresh the list. Nothing was sent.");
  }
  const retry = now.status === "failed" && now.failure === "transaction_failed"; // the ledger says no money moved
  if (now.status === "submitted" || now.status === "sent") throw new PrivateError("ALREADY_DONE", "This payout was already paid. Nothing was sent.");
  if ((now.status !== "approved" && !retry) || now.decidedBy !== o.account) {
    throw new PrivateError("PAYOUT_NOT_PAYABLE", "Only the person who approved a payout can pay it, while the approval is valid. Nothing was sent.");
  }

  const before = journal.get(key);
  if (before && HASH.test(before) && !(retry && before === now.txHash)) {
    const done = await o.payouts.recordTransaction(o.organizationId, now.id, before);
    journal.remove(key);
    journal.remove(`${key}:claim`);
    return { payout: done, receipt: null };
  }
  if (before === "sending" && !o.checkedNotSent) throw uncertain();

  // One device at a time: the service refuses another device's claim (PAYOUT_BEING_PAID).
  let claim = journal.get(`${key}:claim`);
  if (!claim || !HASH.test(claim)) {
    claim = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
    journal.set(`${key}:claim`, claim);
  }
  await o.payouts.claim(o.organizationId, now.id, claim);

  journal.set(key, "sending");
  if (journal.get(key) !== "sending") throw new PrivateError("INVALID_INPUT", "This browser can't keep a record of the payment, so it wasn't started. Nothing was sent.");
  let submitted = false;
  let hash: string | null = null;
  let receipt: Receipt;
  const { organizationId: _o, payouts: _p, client: _c, account: _a, journal: _j, checkedNotSent: _n, ...spend } = o;
  try {
    receipt = await o.client.sendPrivately(now.recipient, now.asset, now.amount, {
      ...spend,
      onProgress: (e) => {
        if (e.stage === "submitting") submitted = true;
        if (e.stage === "awaiting-confirmation") { submitted = true; hash = e.txHash; journal.set(key, e.txHash); }
        o.onProgress?.(e);
      },
    });
  } catch (e) {
    // An earlier payment is in the way, or only a preparing step went out: this payout wasn't paid.
    const notStarted = e instanceof PaymentUnconfirmedError && !e.started;
    if (!submitted || notStarted) { journal.remove(key); throw e; }
    if (hash === null) throw uncertain(e);
    throw e; // the hash is kept: the next call records it, and the ledger decides
  }
  journal.set(key, receipt.txHash);
  const recorded = await o.payouts.recordTransaction(o.organizationId, now.id, receipt.txHash);
  journal.remove(key);
  journal.remove(`${key}:claim`);
  return { payout: recorded, receipt };
}

function uncertain(cause?: unknown): PrivateError {
  return new PrivateError("PAYOUT_UNCERTAIN", "An earlier try to pay this may have gone through. Check your private balance and activity before paying again. Nothing more was sent.", { cause: isPrivateError(cause) ? cause : undefined });
}
