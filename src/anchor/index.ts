/**
 * `@stealthbridge/sdk/anchor`: local money in and out through an anchor
 * (SEP-1, SEP-10, SEP-24). Testnet only.
 *
 * Nothing here is private. The anchor asks who its customer is, and the
 * payment between the account and the anchor is on the public ledger. Cashing
 * out of a private balance is therefore two public steps: `withdraw` to the
 * user's own account, then `pay` to the anchor.
 *
 * The login token and the anchor's answers stay in memory here. An app should
 * store or report only `AnchorTransferRecord`.
 */
import { fromBaseUnits, toBaseUnits } from "../private/amounts.js";
import { PrivateError } from "../private/errors.js";
import { exclusive } from "../private/lock.js";
import type { DecimalAmount, StellarSigner } from "../private/types.js";
import { toB64, toHex } from "../passkey/xdr.js";
import { canonicalStellarAccountAddress } from "../wallet.js";
import { challengeProblem, encodePayment, sameTransaction, transactionHash, type ClassicPayment } from "./transactions.js";
import { readAnchorToml } from "./toml.js";

const TESTNET = "Test SDF Network ; September 2015";

/** A service that turns Stellar assets into local money and back. */
export interface AnchorProvider {
  /** The domain its stellar.toml is on. */
  homeDomain: string;
  name: string;
  /** Off unless an app turns it on. Only Testnet anchors work at all, whatever this says. */
  enabled: boolean;
}

/** The anchors this SDK knows. Only Stellar's test anchor is on: it moves no real money. */
export const ANCHORS = /* @__PURE__ */ Object.freeze({
  testAnchor: Object.freeze({ homeDomain: "testanchor.stellar.org", name: "Stellar test anchor", enabled: true }),
  moneyGram: Object.freeze({ homeDomain: "stellar.moneygram.com", name: "MoneyGram", enabled: false }),
  link: Object.freeze({ homeDomain: "ngnc.online", name: "LINK (NGNC)", enabled: false }),
}) satisfies Readonly<Record<string, AnchorProvider>>;

/** Who learns what. Show this before the first step. */
export const ANCHOR_DISCLOSURE = /* @__PURE__ */ Object.freeze({
  anchor: "The anchor sees who you are, your account, the amount and your payout details.",
  public: "The payment between your account and the anchor is on the public ledger, with the amount.",
  stealthbridge: "StealthBridge can keep only the anchor's name, its transaction id and a status.",
} as const);

/** `deposit` is local money in, `withdrawal` is local money out. */
export type AnchorTransferKind = "deposit" | "withdrawal";
/** The anchor's status, simplified. `needs_action` means the user has to do something. */
export type AnchorTransferStatus = "started" | "needs_action" | "processing" | "completed" | "failed";
/** All an app may store or report about a transfer. */
export interface AnchorTransferRecord { anchorDomain: string; anchorTransactionId: string; kind: AnchorTransferKind; status: AnchorTransferStatus }

/** What the anchor allows for one asset. */
export interface AnchorAssetLimits { enabled: boolean; min: DecimalAmount | null; max: DecimalAmount | null }
/** An asset both the anchor and the app mean: its code, and its issuer (null for XLM). */
export interface AnchorAsset { code: string; issuer: string | null; deposit: AnchorAssetLimits; withdrawal: AnchorAssetLimits }

/** A transfer as the anchor reports it. Keep it in memory: it has amounts and links to personal details. */
export interface AnchorTransfer {
  record: AnchorTransferRecord;
  /** The anchor's own SEP-24 status. */
  anchorStatus: string;
  /** A withdrawal waiting for the user's payment: `pay` sends exactly this. */
  payment: { to: string; amount: DecimalAmount; memo: { type: "text" | "id" | "hash"; value: string } | null } | null;
  /** The anchor's page about this transfer. */
  moreInfoUrl: string | null;
  /** The anchor's message for the user. */
  message: string | null;
  /** The Stellar transaction, once the anchor knows it. */
  stellarTransactionId: string | null;
}

/** Remembers a payment between reloads, so one withdrawal is never paid twice. `localStorage` fits. */
export interface AnchorJournal {
  /** The remembered payment, if any. */
  getItem(key: string): string | null;
  /** Remembers a payment before it is sent. */
  setItem(key: string, value: string): void;
}

/** Settings of `createAnchorClient`. */
export interface AnchorClientConfig {
  anchor: AnchorProvider;
  /** The user's wallet: `client.walletSigner()`. */
  signer: StellarSigner;
  networkPassphrase: string;
  horizonUrl: string;
  /** Default: `localStorage`. */
  journal?: AnchorJournal;
  /** Default: the global fetch. */
  fetch?: typeof fetch;
}

/** One user at one anchor. */
export interface AnchorClient {
  /** What the anchor offers now, checked against its own stellar.toml. */
  assets(): Promise<AnchorAsset[]>;
  /**
   * Starts a transfer. Open `url` in a new tab: the anchor asks who the user
   * is there. The first call asks the wallet to sign in to the anchor, with a
   * message that can't move money.
   */
  start(kind: AnchorTransferKind, asset: { code: string; issuer: string | null }, amount?: DecimalAmount): Promise<{ url: string; transfer: AnchorTransferRecord }>;
  /** Where a transfer stands, from the anchor. */
  transfer(id: string, kind: AnchorTransferKind): Promise<AnchorTransfer>;
  /**
   * Pays the anchor for a withdrawal it is waiting for, from the user's public
   * balance. Public. Returns once Stellar confirmed it; calling it again for
   * the same withdrawal returns the first payment instead of paying twice.
   * `amount` is what the user was shown: anything else isn't paid.
   */
  pay(id: string, asset: { code: string; issuer: string | null }, amount: DecimalAmount): Promise<{ txHash: string }>;
}

const fail = (code: ConstructorParameters<typeof PrivateError>[0], message: string, cause?: unknown) => new PrivateError(code, message, cause === undefined ? undefined : { cause });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function secureUrl(value: unknown): string | null {
  try { const u = new URL(String(value)); return u.protocol === "https:" && !u.username && !u.password ? u.href : null; } catch { return null; }
}

/** SEP-24 statuses in the five this SDK reports. An unknown one counts as processing: it never claims an end. */
export function anchorTransferStatus(status: string): AnchorTransferStatus {
  if (status === "completed") return "completed";
  if (status === "incomplete") return "started";
  if (["pending_user_transfer_start", "pending_user", "pending_trust", "pending_customer_info_update", "pending_transaction_info_update"].includes(status)) return "needs_action";
  if (["refunded", "expired", "error", "no_market", "too_small", "too_large"].includes(status)) return "failed";
  return "processing";
}

/** Connects one user to one anchor. Nothing is asked of either until a method is called. */
export function createAnchorClient(config: AnchorClientConfig): AnchorClient {
  const { anchor, signer, networkPassphrase } = config;
  if (networkPassphrase !== TESTNET) throw fail("MAINNET_BLOCKED", "Anchors are available on Stellar Testnet only.");
  if (!anchor.enabled) throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} isn't turned on.`);
  if (!/^(?=.{4,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(anchor.homeDomain)) throw fail("INVALID_INPUT", "The anchor's domain isn't valid.");
  if (canonicalStellarAccountAddress(signer.address) !== signer.address) throw fail("UNSUPPORTED_WALLET", "Anchors need a Stellar account (G…).");
  const request = config.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const horizon = config.horizonUrl.replace(/\/$/, "");
  const journal = (): AnchorJournal => {
    const j = config.journal ?? globalThis.localStorage;
    if (!j) throw fail("INVALID_INPUT", "Paying an anchor needs a journal, so a withdrawal is never paid twice.");
    return j;
  };

  async function ask(url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    let res: Response;
    try { res = await request(url, { ...init, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20_000) }); } catch (cause) {
      throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} didn't answer.`, cause);
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.status === 401 || res.status === 403) { token = null; throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} asks you to sign in again.`); }
    if (!res.ok || !isObj(body)) {
      const why = isObj(body) && typeof body.error === "string" ? `: ${body.error.slice(0, 200)}` : ".";
      throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} refused this${why}`);
    }
    return body;
  }

  interface Service { signingKey: string; auth: string; transfer: string; currencies: Array<{ code: string; issuer: string | null }> }
  let service: Promise<Service> | null = null;
  const discover = (): Promise<Service> => {
    service ??= (async () => {
      let text: string;
      try {
        const res = await request(`https://${anchor.homeDomain}/.well-known/stellar.toml`, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        text = await res.text();
      } catch (cause) { throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} didn't answer.`, cause); }
      const t = readAnchorToml(text.slice(0, 100_000));
      if (t.networkPassphrase !== TESTNET) throw fail("MAINNET_BLOCKED", `${anchor.name} isn't a Testnet anchor.`);
      const auth = secureUrl(t.webAuthEndpoint), transfer = secureUrl(t.transferServer);
      if (!auth || !transfer || !t.signingKey || !canonicalStellarAccountAddress(t.signingKey)) throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} doesn't offer this kind of transfer.`);
      return { signingKey: t.signingKey, auth, transfer: transfer.replace(/\/$/, ""), currencies: t.currencies };
    })();
    service.catch(() => { service = null; });
    return service;
  };

  let token: { value: string; until: number } | null = null;
  async function login(): Promise<string> {
    if (token && token.until > Date.now() + 30_000) return token.value;
    const s = await discover();
    const url = new URL(s.auth);
    url.searchParams.set("account", signer.address);
    url.searchParams.set("home_domain", anchor.homeDomain);
    const c = await ask(url.href);
    const challenge = str(c.transaction);
    if (!challenge || (c.network_passphrase !== undefined && c.network_passphrase !== TESTNET)) throw fail("ANCHOR_UNTRUSTED", `${anchor.name} sent a sign-in request for another network.`);
    const problem = await challengeProblem(challenge, { networkPassphrase: TESTNET, signingKey: s.signingKey, homeDomain: anchor.homeDomain, webAuthDomain: url.host, account: signer.address, now: Math.floor(Date.now() / 1000) });
    if (problem) throw fail("ANCHOR_UNTRUSTED", `${anchor.name}'s sign-in request wasn't signed: ${problem}.`);
    const signed = await signer.signTransaction(challenge, { networkPassphrase: TESTNET });
    const answer = await ask(s.auth, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction: signed }) });
    const value = str(answer.token);
    if (!value) throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} didn't sign you in.`);
    let until = Date.now() + 10 * 60_000;
    try { const exp = (JSON.parse(atob(value.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number }).exp; if (exp) until = exp * 1000; } catch { /* not a JWT we can read: ask again after ten minutes */ }
    token = { value, until };
    return value;
  }

  const limits = (v: unknown): AnchorAssetLimits => {
    const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? fromBaseUnits(BigInt(Math.round(x * 1e7))) : null);
    return isObj(v) ? { enabled: v.enabled === true, min: n(v.min_amount), max: n(v.max_amount) } : { enabled: false, min: null, max: null };
  };
  async function listed(asset: { code: string; issuer: string | null }): Promise<string> {
    const { currencies } = await discover();
    if (!currencies.some((c) => c.code === asset.code && c.issuer === asset.issuer)) throw fail("INVALID_INPUT", `${anchor.name} doesn't handle this ${asset.code}.`);
    return asset.issuer === null ? "native" : asset.code;
  }

  async function readTransfer(id: string, kind: AnchorTransferKind): Promise<AnchorTransfer & { asset: string | null }> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw fail("INVALID_INPUT", "The anchor's transaction id isn't valid.");
    const jwt = await login();
    const body = await ask(`${(await discover()).transfer}/transaction?id=${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${jwt}` } });
    const t = body.transaction;
    if (!isObj(t) || t.id !== id || typeof t.status !== "string" || t.kind !== kind) throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} sent an incomplete answer.`);
    let payment: AnchorTransfer["payment"] = null;
    if (kind === "withdrawal" && t.status === "pending_user_transfer_start") {
      const to = str(t.withdraw_anchor_account), amount = str(t.amount_in), memo = str(t.withdraw_memo), type = t.withdraw_memo_type;
      if (to && canonicalStellarAccountAddress(to) === to && amount && (!memo || type === "text" || type === "id" || type === "hash")) {
        payment = { to, amount: fromBaseUnits(toBaseUnits(amount)), memo: memo ? { type: type as "text" | "id" | "hash", value: memo } : null };
      }
    }
    return {
      record: { anchorDomain: anchor.homeDomain, anchorTransactionId: id, kind, status: anchorTransferStatus(t.status) },
      anchorStatus: t.status, payment, moreInfoUrl: secureUrl(t.more_info_url), message: str(t.message), stellarTransactionId: str(t.stellar_transaction_id),
      asset: str(t.amount_in_asset),
    };
  }

  /** True when the ledger has it, false when it failed there, null when Horizon doesn't know it. */
  async function onLedger(hash: string): Promise<boolean | null> {
    let res: Response;
    try { res = await request(`${horizon}/transactions/${hash}`, { signal: AbortSignal.timeout(20_000) }); } catch (cause) { throw fail("NETWORK", "Stellar didn't answer.", cause); }
    if (res.status === 404) return null;
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok || !isObj(body)) throw fail("NETWORK", "Stellar didn't answer.");
    return body.successful === true;
  }

  /** Close time (Unix seconds) of Horizon's latest ledger: the network's clock, not this device's. */
  async function ledgerTime(): Promise<number> {
    let body: unknown = null;
    try { const res = await request(`${horizon}/ledgers?order=desc&limit=1`, { signal: AbortSignal.timeout(20_000) }); body = res.ok ? await res.json() : null; } catch (cause) { throw fail("NETWORK", "Stellar didn't answer.", cause); }
    const records = isObj(body) && isObj(body._embedded) ? body._embedded.records : null;
    const at = Array.isArray(records) && isObj(records[0]) ? Date.parse(String(records[0].closed_at)) : NaN;
    if (!Number.isFinite(at)) throw fail("NETWORK", "Stellar didn't answer.");
    return Math.floor(at / 1000);
  }

  return {
    async assets() {
      const s = await discover();
      const info = await ask(`${s.transfer}/info`);
      const side = (k: string, code: string) => limits(isObj(info[k]) ? (info[k] as Record<string, unknown>)[code] : null);
      return s.currencies.map((c) => {
        const key = c.issuer === null ? "native" : c.code;
        return { ...c, deposit: side("deposit", key), withdrawal: side("withdraw", key) };
      });
    },

    async start(kind, asset, amount) {
      const code = await listed(asset);
      const jwt = await login();
      const body: Record<string, string> = { asset_code: code, account: signer.address };
      if (asset.issuer !== null) body.asset_issuer = asset.issuer;
      if (amount !== undefined) body.amount = fromBaseUnits(toBaseUnits(amount));
      const answer = await ask(`${(await discover()).transfer}/transactions/${kind === "deposit" ? "deposit" : "withdraw"}/interactive`,
        { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` }, body: JSON.stringify(body) });
      const url = secureUrl(answer.url), id = str(answer.id);
      if (!url || !id || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw fail("ANCHOR_UNAVAILABLE", `${anchor.name} sent an incomplete answer.`);
      return { url, transfer: { anchorDomain: anchor.homeDomain, anchorTransactionId: id, kind, status: "started" } };
    },

    async transfer(id, kind) {
      const { asset: _, ...t } = await readTransfer(id, kind);
      return t;
    },

    async pay(id, asset, amount) {
      // One payment at a time across tabs: the saved record below must not change while a wallet prompt is open.
      return exclusive(`anchor:${anchor.homeDomain}:${signer.address}`, async () => {
        const store = journal();
        const key = `stealthbridge-anchor:${anchor.homeDomain}:${signer.address}:${id}`;
        const settle = async (hash: string, maxTime: number): Promise<"paid" | "not-paid"> => {
          for (;;) {
            // Read the ledger's time first: a "not found" only counts once the network itself was past the time limit.
            const over = await ledgerTime() > maxTime;
            const seen = await onLedger(hash);
            if (seen !== null) return seen ? "paid" : "not-paid";
            if (over) return "not-paid";
            await sleep(3000);
          }
        };
        const earlier = store.getItem(key);
        if (earlier) {
          const [hash, maxTime] = earlier.split(":");
          if (!/^[0-9a-f]{64}$/.test(hash ?? "") || !/^\d+$/.test(maxTime ?? "")) throw fail("PAYOUT_UNCERTAIN", "An earlier payment for this withdrawal can't be read. Check your account before paying again.");
          if (await settle(hash!, Number(maxTime)) === "paid") return { txHash: hash! };
        }
        const code = await listed(asset);
        const t = await readTransfer(id, "withdrawal");
        if (!t.payment) throw fail("INVALID_INPUT", `${anchor.name} isn't waiting for a payment for this withdrawal.`);
        if (toBaseUnits(t.payment.amount) !== toBaseUnits(amount)) throw fail("ANCHOR_UNTRUSTED", `${anchor.name} now asks for ${t.payment.amount} ${asset.code}, not ${amount}.`);
        const expected = asset.issuer === null ? ["stellar:native", "native"] : [`stellar:${code}:${asset.issuer}`];
        if (t.asset !== null && !expected.includes(t.asset)) throw fail("ANCHOR_UNTRUSTED", `${anchor.name} asks for another currency than you chose.`);

        let accountState: unknown;
        try { const res = await request(`${horizon}/accounts/${signer.address}`, { signal: AbortSignal.timeout(20_000) }); accountState = res.ok ? await res.json() : null; } catch (cause) { throw fail("NETWORK", "Stellar didn't answer.", cause); }
        const sequence = isObj(accountState) ? str(accountState.sequence) : null;
        if (!sequence || !/^\d+$/.test(sequence)) throw fail("NETWORK", "Couldn't read your account from Stellar.");
        const maxTime = await ledgerTime() + 180;
        const p: ClassicPayment = { source: signer.address, sequence: BigInt(sequence) + 1n, fee: 10_000, maxTime, to: t.payment.to, memo: t.payment.memo, asset, units: toBaseUnits(t.payment.amount) };
        let encoded: ReturnType<typeof encodePayment>;
        try { encoded = encodePayment(p); } catch (cause) { throw fail("ANCHOR_UNTRUSTED", `${anchor.name} sent payment details that can't be used.`, cause); }
        const signed = await signer.signTransaction(toB64(encoded.envelope), { networkPassphrase: TESTNET });
        if (!sameTransaction(signed, encoded.tx)) throw fail("UNSUPPORTED_WALLET", "The wallet changed the payment, so it wasn't sent.");
        const hash = toHex(await transactionHash(encoded.tx, TESTNET));
        store.setItem(key, `${hash}:${maxTime}`);
        if (store.getItem(key) !== `${hash}:${maxTime}`) throw fail("INVALID_INPUT", "This browser can't remember the payment, so it wasn't sent.");
        let rejected: string | null = null;
        try {
          const res = await request(`${horizon}/transactions`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ tx: signed }), signal: AbortSignal.timeout(60_000) });
          if (res.status === 400) rejected = JSON.stringify(((await res.json().catch(() => ({}))) as { extras?: { result_codes?: unknown } }).extras?.result_codes ?? "");
        } catch { /* it may have arrived: the ledger decides below */ }
        if (rejected !== null) {
          if (/underfunded|insufficient_balance|low_reserve|no_trust/.test(rejected)) throw fail("INSUFFICIENT_BALANCE", "Your public balance doesn't cover this payment.");
          // Another reason, such as a sequence already used, can also mean it arrived before: ask the ledger.
        }
        if (await settle(hash, maxTime) !== "paid") throw fail("NETWORK", `Stellar didn't accept the payment${rejected ? ` (${rejected})` : ""}. Nothing was paid.`);
        return { txHash: hash };
      }, () => fail("INVALID_INPUT", "Another payment to the anchor is still running, maybe in another tab. Nothing was paid by this one."));
    },
  };
}
