/**
 * Device-held secrets for the private module, encrypted at rest.
 *
 * Each secret is sealed with AES-256-GCM under a wrapping key that WebCrypto
 * generates as non-extractable and that only ever lives in IndexedDB as a
 * CryptoKey: script on the page can use it but cannot read its bytes. The
 * secrets themselves (a device Ed25519 seed for wallets without SEP-53, and
 * the 32-byte key of the upstream encrypted note database) must stay
 * exportable in sealed form so the user can make a passphrase-protected backup.
 */

export interface SealedSecret {
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

/** Minimal persistence the private client needs; IndexedDB in browsers. */
export interface KeyStore {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryKeyStore implements KeyStore {
  readonly #map = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> { return this.#map.get(key) as T | undefined; }
  async put<T>(key: string, value: T): Promise<void> { this.#map.set(key, value); }
  async delete(key: string): Promise<void> { this.#map.delete(key); }
  async clear(): Promise<void> { this.#map.clear(); }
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

  get<T>(key: string): Promise<T | undefined> { return this.#tx<T | undefined>("readonly", (s) => s.get(key)); }
  async put<T>(key: string, value: T): Promise<void> { await this.#tx("readwrite", (s) => s.put(value, key)); }
  async delete(key: string): Promise<void> { await this.#tx("readwrite", (s) => s.delete(key)); }
  async clear(): Promise<void> { await this.#tx("readwrite", (s) => s.clear()); }
}

const WRAPPING_KEY = "wrapping-key";

async function wrappingKey(store: KeyStore): Promise<CryptoKey> {
  const existing = await store.get<CryptoKey>(WRAPPING_KEY);
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await store.put(WRAPPING_KEY, key);
  return key;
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
