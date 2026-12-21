/**
 * Anonymous relay tokens. The relay that hides your address takes one token
 * per payment instead of the signed-in session, so StealthBridge's
 * records don't say whose payment it submits.
 *
 * Tokens are blind signatures (RFC 9474, RSABSSA-SHA384-PSS-Deterministic,
 * from `@cloudflare/blindrsa-ts`): this device picks random values, has them
 * signed blinded while the user is signed in, and unblinds the signatures
 * itself. The server has never seen a token until it is spent.
 *
 * Fetch them ahead of time (`refill()` when the user opens the app): a token
 * fetched just before it is spent can be guessed at by timing and IP address.
 * A refill asks for a full batch, and only when half are gone, so the server
 * can't read from it how many payments this user just made. Tokens are kept sealed in the key store and removed before use, so
 * none is sent twice, and no error, event or log contains one.
 */
import { PrivateError } from "./errors.js";
import { IndexedDbKeyStore, openSecret, sealSecret } from "./keystore.js";
import type { KeyStore } from "./keystore.js";

/** The request header that carries a relay token. */
export const RELAY_TOKEN_HEADER = "x-stealthbridge-relay-token";
const MESSAGE = new TextEncoder().encode("stealthbridge-relay-token-v1\n");
const SECRET = "relay-tokens";
const MODULUS_BYTES = 256;

/** This device's anonymous relay tokens. */
export interface RelayTokens {
  /** Unexpired tokens on this device. */
  available(): Promise<number>;
  /**
   * Gets a full batch when fewer than half of `target` are left, and does
   * nothing otherwise. Needs the signed-in session. Returns how many are then
   * available. Calls at the same time share one request.
   */
  refill(): Promise<number>;
  /** Removes one token and returns it. `RELAY_TOKENS_EMPTY` if there is none: call `refill()`. */
  take(): Promise<string>;
}

/** Settings of `createRelayTokens`. */
export interface RelayTokensConfig {
  /**
   * The relay's public key, e.g. "https://…/v1/relay/tokens/key". Read without
   * the session, and checked against the published list (`keysUrl`) before
   * any token is signed with it.
   */
  keyUrl: string;
  /**
   * The relay's published list of keys, the same for everyone. Default: next
   * to `keyUrl` ("…/v1/relay/keys") when `keyUrl` ends in "/v1/relay/tokens/key";
   * otherwise no check. It comes from the same server, so it protects only if
   * someone else also watches the list: a server that gave one person a key of
   * their own would have to publish it there (PRIVACY-MODEL.md).
   */
  keysUrl?: string;
  /** The app's signed-in route that has a batch signed, e.g. "/api/relay/tokens". */
  issueUrl: string;
  /** Tokens to ask for when the device runs low (default 20, at most 40). */
  target?: number;
  /** Default: IndexedDB, as the private client. */
  keyStore?: KeyStore;
  /** Default: the global fetch. */
  fetch?: typeof fetch;
}

interface Held { token: string; until: number }
interface TokenKey { keyId: string; n: string; e: string; spendUntilUnix: number; maxBatch: number }

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const base64url = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function tokenKey(v: unknown): TokenKey | null {
  const k = v as Partial<TokenKey> | null;
  const ok = k && typeof k === "object" && /^[0-9a-f]{16}$/.test(String(k.keyId)) && typeof k.n === "string" &&
    /^[0-9a-f]+$/.test(k.n) && k.n.length === 2 * MODULUS_BYTES && k.e === "010001" &&
    Number.isSafeInteger(k.spendUntilUnix) && Number.isSafeInteger(k.maxBatch) && k.maxBatch! > 0;
  return ok ? (k as TokenKey) : null;
}

/** Keeps anonymous relay tokens on this device. The server signs them without seeing them, so its records don't say whose payment a token pays for. */
export function createRelayTokens(config: RelayTokensConfig): RelayTokens {
  const store = config.keyStore ?? new IndexedDbKeyStore();
  const keysUrl = config.keysUrl ?? (config.keyUrl.endsWith("/v1/relay/tokens/key") ? config.keyUrl.replace(/\/tokens\/key$/, "/keys") : undefined);
  const target = Math.min(Math.max(1, Math.trunc(config.target ?? 20)), 40);
  const request: typeof fetch = (url, init) => (config.fetch ?? globalThis.fetch)(url, init);
  let refilling: Promise<number> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  /** One change at a time: across tabs where the browser has Web Locks, always within the page. */
  function alone<T>(run: () => Promise<T>): Promise<T> {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    const next = queue.then(() => (locks ? locks.request("stealthbridge-relay-tokens", run) as Promise<T> : run()));
    queue = next.catch(() => undefined);
    return next;
  }
  async function held(): Promise<Held[]> {
    const sealed = await openSecret(store, SECRET).catch(() => undefined);
    if (!sealed) return [];
    const now = Date.now() / 1000;
    return (JSON.parse(new TextDecoder().decode(sealed)) as Held[]).filter((t) => t.until > now);
  }
  const hold = (tokens: Held[]) => sealSecret(store, SECRET, new TextEncoder().encode(JSON.stringify(tokens)));

  async function answer(url: string, init: RequestInit): Promise<unknown> {
    let res: Response;
    try { res = await request(url, init); } catch (cause) {
      throw new PrivateError("RELAY_UNAVAILABLE", "The relay didn't answer. Nothing was sent.", { cause });
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) return body;
    const given = (body as { error?: unknown } | null)?.error;
    const code = typeof given === "string" ? given : String(res.status);
    if (res.status === 429) throw new PrivateError("RELAY_RATE_LIMITED", `No more relay tokens today (${code}). Nothing was sent.`);
    throw new PrivateError("RELAY_UNAVAILABLE", `Relay tokens aren't available (${code}). Nothing was sent.`);
  }

  async function issue(count: number): Promise<Held[]> {
    const bad = () => new PrivateError("RELAY_UNAVAILABLE", "The relay's token key or signatures aren't valid. Nothing was sent.");
    const key = tokenKey(await answer(config.keyUrl, { credentials: "omit", cache: "no-store" }));
    if (!key) throw bad();
    if (keysUrl) {
      // The shared, cacheable copy: no session, and no cache bypass.
      const list = (await answer(keysUrl, { credentials: "omit" })) as { version?: unknown; keys?: unknown } | null;
      const listed = list?.version === 1 && Array.isArray(list.keys) &&
        list.keys.some((k: { keyId?: unknown; n?: unknown; e?: unknown }) => k?.keyId === key.keyId && k?.n === key.n && k?.e === key.e);
      if (!listed) throw new PrivateError("RELAY_UNAVAILABLE", "The relay's token key isn't on its published list, so it wasn't used. Nothing was sent.");
    }
    const { RSABSSA } = await import("@cloudflare/blindrsa-ts");
    const suite = RSABSSA.SHA384.PSS.Deterministic();
    const publicKey = await crypto.subtle.importKey("jwk",
      { kty: "RSA", n: base64url(unhex(key.n)), e: base64url(unhex(key.e)), alg: "PS384", ext: true },
      { name: "RSA-PSS", hash: "SHA-384" }, true, ["verify"]);
    const wanted = await Promise.all(Array.from({ length: Math.min(count, key.maxBatch) }, async () => {
      const nonce = crypto.getRandomValues(new Uint8Array(32));
      const message = suite.prepare(new Uint8Array([...MESSAGE, ...nonce]));
      return { nonce, message, ...(await suite.blind(publicKey, message)) };
    }));
    const reply = await answer(config.issueUrl, {
      method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", cache: "no-store",
      body: JSON.stringify({ keyId: key.keyId, blinded: wanted.map((w) => hex(w.blindedMsg)) }),
    }) as { signatures?: unknown } | null;
    const signatures = reply?.signatures;
    if (!Array.isArray(signatures) || signatures.length !== wanted.length ||
      !signatures.every((s) => typeof s === "string" && s.length === 2 * MODULUS_BYTES && /^[0-9a-f]+$/.test(s))) throw bad();
    return Promise.all(wanted.map(async (w, i) => {
      // Also checks the signature, so a server can't mark a token with a bad one.
      const signature = await suite.finalize(publicKey, w.message, unhex(signatures[i] as string), w.inv).catch(() => { throw bad(); });
      return { token: `v1.${key.keyId}.${hex(w.nonce)}.${hex(signature)}`, until: key.spendUntilUnix };
    }));
  }

  return {
    available: async () => (await held()).length,
    refill() {
      refilling ??= (async () => {
        for (;;) {
          if ((await held()).length >= target / 2) break;
          const fresh = await issue(target);
          await alone(async () => hold([...(await held()), ...fresh]));
        }
        return (await held()).length;
      })().finally(() => { refilling = null; });
      return refilling;
    },
    take: () => alone(async () => {
      // Oldest first, and gone from the device before it is sent.
      const [next, ...rest] = await held();
      if (!next) throw new PrivateError("RELAY_TOKENS_EMPTY", "This device has no relay tokens left. Nothing was sent.");
      await hold(rest);
      return next.token;
    }),
  };
}

/**
 * Sends one request that a token pays for, without the session. A token the
 * relay says was spent or expired is dropped and the next one is used: the
 * relay refuses those before it does anything.
 */
export async function withRelayToken(tokens: RelayTokens, send: (headers: Record<string, string>) => Promise<Response>): Promise<Response> {
  for (let tries = 0; ; tries++) {
    const res = await send({ [RELAY_TOKEN_HEADER]: await tokens.take() });
    if (tries >= 3 || (res.status !== 401 && res.status !== 409)) return res;
    const code = ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error;
    if (code !== "TOKEN_SPENT" && code !== "TOKEN_EXPIRED") return res;
  }
}
