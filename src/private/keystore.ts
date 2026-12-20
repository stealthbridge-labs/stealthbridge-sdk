/**
 * Device-held secrets for the private module, encrypted at rest.
 *
 * Each secret is sealed with AES-256-GCM under a wrapping key that WebCrypto
 * generates as non-extractable and that only ever lives in IndexedDB as a
 * CryptoKey: script on the page can use it but cannot read its bytes. The
 * secrets themselves (a device Ed25519 seed for wallets without SEP-53, and
 * the 32-byte key of the upstream encrypted note database) must stay
 * exportable in sealed form so the user can make a passphrase-protected backup.
 *
 * What this does and doesn't protect against: PRIVACY-MODEL.md, "Key handling".
 */

export interface SealedSecret {
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

/** Minimal persistence the private client needs; IndexedDB in browsers. */
export interface KeyStore {
  /** Reads an entry, or undefined. */
  get<T>(key: string): Promise<T | undefined>;
  /** Stores an entry. */
  put<T>(key: string, value: T): Promise<void>;
  /** Removes an entry. */
  delete(key: string): Promise<void>;
  /** Removes everything. */
  clear(): Promise<void>;
  /**
   * Optional: store `value` only if `key` is absent, atomically, and return
   * what the store then holds. Lets two tabs that start at once agree on one
   * wrapping key; without it the SDK still agrees within one page.
   */
  putIfAbsent?<T>(key: string, value: T): Promise<T>;
}

export class MemoryKeyStore implements KeyStore {
  readonly #map = new Map<string, unknown>();
  /** Reads an entry, or undefined. */
  async get<T>(key: string): Promise<T | undefined> { return this.#map.get(key) as T | undefined; }
  /** Stores an entry. */
  async put<T>(key: string, value: T): Promise<void> { this.#map.set(key, value); }
  /** Removes an entry. */
  async delete(key: string): Promise<void> { this.#map.delete(key); }
  /** Removes everything. */
  async clear(): Promise<void> { this.#map.clear(); }
  async putIfAbsent<T>(key: string, value: T): Promise<T> {
    if (!this.#map.has(key)) this.#map.set(key, value);
    return this.#map.get(key) as T;
  }
}

/** IndexedDB store; CryptoKey values are stored by structured clone. */
export class IndexedDbKeyStore implements KeyStore {
  readonly #name: string;
  #db: Promise<IDBDatabase> | null = null;
  constructor(name = "stealthbridge-private") { this.#name = name; }

  #open(): Promise<IDBDatabase> {
    this.#db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(this.#name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.#db;
  }

  async #tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.#open();
    return new Promise<T>((resolve, reject) => {
      const req = run(db.transaction("kv", mode).objectStore("kv"));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  }

  /** Reads an entry, or undefined. */
  get<T>(key: string): Promise<T | undefined> { return this.#tx<T | undefined>("readonly", (s) => s.get(key)); }
  /** Stores an entry. */
  async put<T>(key: string, value: T): Promise<void> { await this.#tx("readwrite", (s) => s.put(value, key)); }
  /** Removes an entry. */
  async delete(key: string): Promise<void> { await this.#tx("readwrite", (s) => s.delete(key)); }
  /** Removes everything. */
  async clear(): Promise<void> { await this.#tx("readwrite", (s) => s.clear()); }
  /** One readwrite transaction: IndexedDB runs it alone, so two tabs can't both write the key. */
  async putIfAbsent<T>(key: string, value: T): Promise<T> {
    const db = await this.#open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      const s = tx.objectStore("kv");
      let held: T = value;
      const read = s.get(key);
      read.onsuccess = () => {
        if (read.result === undefined) s.add(value, key);
        else held = read.result as T;
      };
      tx.oncomplete = () => resolve(held);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
}

const WRAPPING_KEY = "wrapping-key";

/** One lookup per store at a time: concurrent first uses must not each create a key. */
const pending = new WeakMap<KeyStore, Promise<CryptoKey>>();

/**
 * The store's wrapping key, created once. Two callers that found no key and
 * each stored their own would leave a secret sealed under a key that was then
 * overwritten: unreadable, and with it the user's notes.
 */
function wrappingKey(store: KeyStore): Promise<CryptoKey> {
  let p = pending.get(store);
  if (!p) {
    p = (async () => {
      const existing = await store.get<CryptoKey>(WRAPPING_KEY);
      if (existing) return existing;
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      if (store.putIfAbsent) return store.putIfAbsent(WRAPPING_KEY, key);
      await store.put(WRAPPING_KEY, key);
      return key;
    })();
    pending.set(store, p);
    // Shared only while in flight: later calls read the store again, so a
    // cleared store (forgetKeys) gets a new key that is actually stored.
    const done = () => { if (pending.get(store) === p) pending.delete(store); };
    p.then(done, done);
  }
  return p;
}

export async function sealSecret(store: KeyStore, name: string, secret: Uint8Array): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ad = new TextEncoder().encode(name);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: ad }, await wrappingKey(store), secret as BufferSource));
  await store.put<SealedSecret>(`secret:${name}`, { iv, ciphertext });
}

export async function openSecret(store: KeyStore, name: string): Promise<Uint8Array | undefined> {
  const sealed = await store.get<SealedSecret>(`secret:${name}`);
  if (!sealed) return undefined;
  const ad = new TextEncoder().encode(name);
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: sealed.iv as BufferSource, additionalData: ad }, await wrappingKey(store), sealed.ciphertext as BufferSource));
}
