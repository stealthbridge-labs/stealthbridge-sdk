/**
 * The SDK's key store as one encrypted file (mode 0600). Its whole content is
 * sealed with AES-256-GCM under a key that Argon2id derives from the
 * passphrase, at the same cost as a backup file. Nothing is ever written
 * unencrypted. Each change writes a new file and renames it into place.
 */
import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm } from "node:fs/promises";
import { deserialize, serialize } from "node:v8";
import { BACKUP_ARGON2ID, backupKeyBytesV2, checkPassphrase } from "../backup.js";
import { PrivateError } from "../errors.js";
import type { KeyStore } from "../keystore.js";

const HEAD = { kind: "stealthbridge-node-keys", version: 1, kdf: { name: "argon2id", version: 19, ...BACKUP_ARGON2ID }, cipher: "AES-256-GCM" } as const;
const associated = (salt: string) => new TextEncoder().encode(JSON.stringify({ ...HEAD, salt }));
const WRAPPING_KEY = "wrapping-key";
/** Entries `clear()` keeps: forgetting the private keys must not delete the Stellar account's key. */
const ACCOUNT = "account:";
const damaged = (cause?: unknown) => new PrivateError("INVALID_INPUT", "Wrong passphrase, or the key file is damaged.", { cause });

export class FileKeyStore implements KeyStore {
  #writes: Promise<void> = Promise.resolve();
  private constructor(readonly path: string, private readonly salt: string, private readonly key: CryptoKey, private readonly map: Map<string, unknown>, private wrapping: CryptoKey) {}

  /** Opens the key file, or makes one when `create` is set and there is none. An existing file is never replaced. */
  static async open(path: string, passphrase: string, o: { create?: boolean } = {}): Promise<FileKeyStore> {
    let text: string | null = null;
    try { text = await readFile(path, "utf8"); } catch (cause) {
      if ((cause as { code?: string }).code !== "ENOENT") throw new PrivateError("INVALID_INPUT", "The key file couldn't be read.", { cause });
      if (!o.create) throw new PrivateError("KEYS_MISSING", "There is no key file here yet. Create one first.");
    }
    if (text === null) {
      checkPassphrase(passphrase);
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const raw = crypto.getRandomValues(new Uint8Array(32));
      const store = new FileKeyStore(path, Buffer.from(salt).toString("base64"), await derive(passphrase, salt), new Map<string, unknown>([["raw", raw]]), await wrap(raw));
      await store.#save(true);
      return store;
    }
    let file: { salt: string; iv: string; data: string };
    try {
      file = JSON.parse(text) as typeof file;
      const { salt, iv, data, ...head } = file;
      if (JSON.stringify(head) !== JSON.stringify(HEAD) || ![salt, iv, data].every((v) => typeof v === "string")) throw new Error("format");
    } catch (cause) { throw new PrivateError("INVALID_INPUT", "This isn't a StealthBridge key file.", { cause }); }
    const key = await derive(passphrase, Buffer.from(file.salt, "base64"));
    let map: Map<string, unknown>;
    try {
      const plain = Buffer.from(await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(file.iv, "base64"), additionalData: associated(file.salt) }, key, Buffer.from(file.data, "base64")));
      // The clone matters: deserialized byte arrays are views into `plain`, which is wiped next.
      try { map = structuredClone(deserialize(plain) as Map<string, unknown>); } finally { plain.fill(0); }
    } catch (cause) { throw damaged(cause); }
    return new FileKeyStore(path, file.salt, key, map, await wrap(map.get("raw") as Uint8Array<ArrayBuffer>));
  }

  #save(fresh = false): Promise<void> {
    const next = this.#writes.then(async () => {
      const plain = serialize(this.map);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: associated(this.salt) }, this.key, plain as Uint8Array<ArrayBuffer>).finally(() => plain.fill(0));
      const text = JSON.stringify({ ...HEAD, salt: this.salt, iv: Buffer.from(iv).toString("base64"), data: Buffer.from(data).toString("base64") });
      const tmp = fresh ? this.path : `${this.path}.${randomUUID()}.tmp`;
      const f = await open(tmp, "wx", 0o600);
      try { await f.writeFile(text); await f.sync(); } finally { await f.close(); }
      if (!fresh) await rename(tmp, this.path).catch(async (e: unknown) => { await rm(tmp, { force: true }); throw e; });
    });
    this.#writes = next.catch(() => undefined);
    return next;
  }

  /** Reads an entry, or undefined. */
  async get<T>(key: string): Promise<T | undefined> { return (key === WRAPPING_KEY ? this.wrapping : this.map.get(`v:${key}`)) as T | undefined; }
  /** Stores an entry. */
  async put<T>(key: string, value: T): Promise<void> { if (key === WRAPPING_KEY) return; this.map.set(`v:${key}`, value); await this.#save(); }
  async putIfAbsent<T>(key: string, value: T): Promise<T> {
    if (key !== WRAPPING_KEY && !this.map.has(`v:${key}`)) await this.put(key, value);
    return (await this.get<T>(key))!;
  }
  /** Removes an entry. */
  async delete(key: string): Promise<void> { if (this.map.delete(`v:${key}`)) await this.#save(); }
  /** Removes the private keys. The Stellar account's key stays. */
  async clear(): Promise<void> {
    for (const k of [...this.map.keys()]) if (k !== "raw" && !k.startsWith(`v:${ACCOUNT}`) && !k.startsWith(`v:secret:${ACCOUNT}`)) this.map.delete(k);
    await this.#save();
  }
}

async function derive(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const raw = await backupKeyBytesV2(passphrase, salt);
  try { return await wrap(raw as Uint8Array<ArrayBuffer>); } finally { raw.fill(0); }
}
const wrap = (raw: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
