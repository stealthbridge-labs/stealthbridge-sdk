/**
 * Passphrase-protected backup file for shielded keys.
 *
 * Version 2 (written now): Argon2id (RFC 9106, version 0x13; 64 MiB, 3 passes,
 * 4 lanes, 16-byte random salt) stretches the NFC-normalised passphrase into a
 * 256-bit AES-GCM key (WebCrypto, non-extractable, 12-byte random IV). The
 * associated data binds the format, the network passphrase, the purpose and
 * every KDF and cipher parameter, so none can be edited without failing
 * decryption. Argon2id comes from @noble/hashes (pure JS, no WebAssembly).
 *
 * Version 1 (read only): PBKDF2-HMAC-SHA256, 600,000 iterations, AES-256-GCM
 * with the header as associated data. Files written before version 2 still
 * restore; nothing writes version 1 any more.
 *
 * Parameters, measurements and test vectors: PRIVACY-MODEL.md, "Key handling".
 */
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { PrivateError } from "./errors.js";
import type { ShieldedKeySource } from "./types.js";
import { toBase64 } from "./sep53.js";

export const BACKUP_KIND = "stealthbridge-shielded-keys" as const;
export const BACKUP_VERSION = 2 as const;

/** What a backup is for; authenticated, so a file can't be relabelled. */
export type BackupPurpose = "wallet-keys" | "passkey-account-keys" | "recovery-key";
const PURPOSES: readonly BackupPurpose[] = ["wallet-keys", "passkey-account-keys", "recovery-key"];
/** Files that hold shielded keys; a recovery key is opened only where it is asked for by name. */
const SHIELDED: readonly BackupPurpose[] = ["wallet-keys", "passkey-account-keys"];

/** Argon2id cost written into new files (RFC 9106 section 4, second recommended option). */
export const BACKUP_ARGON2ID = Object.freeze({ memoryKiB: 65_536, iterations: 3, parallelism: 4 });
/** Accepted when reading: never below what we write, and bounded so a file can't ask for unbounded memory or time. */
const READ_BOUNDS = { memoryKiB: [65_536, 262_144], iterations: [3, 10], parallelism: [1, 8] } as const;
const ARGON2_VERSION = 0x13;
const V1_ITERATIONS = 600_000;

export interface BackupPayload {
  /** G… account the notes belong to (the device address for device keys). */
  owner: string;
  /** The wallet account that connected, which may differ from `owner`. */
  wallet: string;
  keySource: ShieldedKeySource | "recovery-key";
  /** Device Ed25519 seed, base64; for every source but `wallet-message`. */
  deviceSeed?: string;
  /** Key of the upstream encrypted note database, base64. */
  databaseKey: string;
  createdAt: string;
}

interface BackupFileV1 {
  kind: typeof BACKUP_KIND;
  version: 1;
  kdf: { name: "PBKDF2"; hash: "SHA-256"; iterations: number; salt: string };
  cipher: { name: "AES-GCM"; iv: string };
  ciphertext: string;
}

interface BackupFileV2 {
  kind: typeof BACKUP_KIND;
  version: 2;
  network: string;
  purpose: BackupPurpose;
  kdf: { name: "argon2id"; version: 19; memoryKiB: number; iterations: number; parallelism: number; salt: string };
  cipher: { name: "AES-GCM"; iv: string };
  ciphertext: string;
}

export interface BackupContext {
  /** The network the keys are for; written into the file and authenticated. */
  networkPassphrase: string;
  purpose: BackupPurpose;
}

export interface BackupExpectation {
  /** Refuse a file made for another network (version 2; version 1 files don't name one). */
  networkPassphrase: string;
  /** Refuse a version 2 file made for another purpose. Default: either kind of shielded keys. */
  purposes?: readonly BackupPurpose[];
}

const utf8 = new TextEncoder();
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const notABackup = () => new PrivateError("INVALID_INPUT", "This is not a StealthBridge key backup.");

export function checkPassphrase(passphrase: string): void {
  if (typeof passphrase !== "string" || passphrase.length < 12) throw new PrivateError("INVALID_INPUT", "Use a passphrase of at least 12 characters.");
}

/** The exact associated data of a version 2 file: every header field, in a fixed order. */
export function backupAssociatedDataV2(head: Omit<BackupFileV2, "ciphertext">): Uint8Array {
  const { kdf, cipher } = head;
  return utf8.encode(JSON.stringify([head.kind, head.version, head.network, head.purpose,
    kdf.name, kdf.version, kdf.memoryKiB, kdf.iterations, kdf.parallelism, kdf.salt, cipher.name, cipher.iv]));
}

/**
 * Argon2id of the NFC-normalised passphrase, as raw bytes. Exposed for the
 * test vectors; the backup functions import it straight into WebCrypto and
 * wipe it.
 */
export async function backupKeyBytesV2(passphrase: string, salt: Uint8Array,
  cost: { memoryKiB: number; iterations: number; parallelism: number } = BACKUP_ARGON2ID): Promise<Uint8Array> {
  const password = utf8.encode(passphrase.normalize("NFC"));
  try {
    return await argon2idAsync(password, salt, {
      m: cost.memoryKiB, t: cost.iterations, p: cost.parallelism, version: ARGON2_VERSION, dkLen: 32,
      maxmem: READ_BOUNDS.memoryKiB[1] * 1024 + 1024,
    });
  } finally { password.fill(0); }
}

async function aesKey(raw: Uint8Array): Promise<CryptoKey> {
  try { return await crypto.subtle.importKey("raw", raw as BufferSource, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]); }
  finally { raw.fill(0); }
}

/**
 * Write a version 2 backup. `random` is for test vectors only: real files
 * always take a fresh salt and IV from the system's CSPRNG.
 */
export async function encryptBackup(payload: BackupPayload, passphrase: string, context: BackupContext,
  random?: { salt: Uint8Array; iv: Uint8Array }): Promise<string> {
  checkPassphrase(passphrase);
  if (!context?.networkPassphrase || !PURPOSES.includes(context.purpose)) throw new PrivateError("INVALID_INPUT", "A backup needs its network and purpose.");
  const salt = random?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const iv = random?.iv ?? crypto.getRandomValues(new Uint8Array(12));
  if (salt.length !== 16 || iv.length !== 12) throw new PrivateError("INVALID_INPUT", "Backup salt must be 16 bytes and IV 12 bytes.");
  const head: Omit<BackupFileV2, "ciphertext"> = {
    kind: BACKUP_KIND, version: BACKUP_VERSION, network: context.networkPassphrase, purpose: context.purpose,
    kdf: { name: "argon2id", version: 19, ...BACKUP_ARGON2ID, salt: toBase64(salt) },
    cipher: { name: "AES-GCM", iv: toBase64(iv) },
  };
  const key = await aesKey(await backupKeyBytesV2(passphrase, salt));
  const plain = utf8.encode(JSON.stringify(payload));
  try {
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: backupAssociatedDataV2(head) as BufferSource },
      key, plain as BufferSource);
    return JSON.stringify({ ...head, ciphertext: toBase64(new Uint8Array(ct)) } satisfies BackupFileV2);
  } finally { plain.fill(0); }
}

const inRange = (v: unknown, [lo, hi]: readonly [number, number]) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const isB64 = (v: unknown, bytes: number): boolean => {
  if (typeof v !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return false;
  try { return fromB64(v).length === bytes; } catch { return false; }
};

function parseV2(file: Record<string, unknown>): BackupFileV2 {
  const f = file as unknown as BackupFileV2;
  const kdf = f.kdf, cipher = f.cipher;
  if (typeof f.network !== "string" || !f.network || !PURPOSES.includes(f.purpose)
    || kdf?.name !== "argon2id" || kdf.version !== 19 || !inRange(kdf.memoryKiB, READ_BOUNDS.memoryKiB)
    || !inRange(kdf.iterations, READ_BOUNDS.iterations) || !inRange(kdf.parallelism, READ_BOUNDS.parallelism)
    || !isB64(kdf.salt, 16) || cipher?.name !== "AES-GCM" || !isB64(cipher.iv, 12) || typeof f.ciphertext !== "string") {
    throw notABackup();
  }
  return f;
}

function parseV1(file: Record<string, unknown>): BackupFileV1 {
  const f = file as unknown as BackupFileV1;
  if (f.kdf?.name !== "PBKDF2" || f.kdf.hash !== "SHA-256" || f.cipher?.name !== "AES-GCM"
    || !Number.isInteger(f.kdf.iterations) || f.kdf.iterations < 100_000 || f.kdf.iterations > 10_000_000
    || typeof f.kdf.salt !== "string" || typeof f.cipher.iv !== "string" || typeof f.ciphertext !== "string") {
    throw notABackup();
  }
  return f;
}

async function v1Key(passphrase: string, file: BackupFileV1): Promise<CryptoKey> {
  // Version 1 used the passphrase exactly as typed (no normalisation): keep it so old files open.
  const password = utf8.encode(passphrase);
  try {
    const base = await crypto.subtle.importKey("raw", password as BufferSource, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: fromB64(file.kdf.salt) as BufferSource, iterations: file.kdf.iterations },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  } finally { password.fill(0); }
}

/** Version 1 associated data: the header as written by 0.4.0-next.8 and earlier. */
function v1AssociatedData(file: BackupFileV1): Uint8Array {
  return utf8.encode(JSON.stringify([file.kind, file.version, file.kdf, file.cipher]));
}

/**
 * Read a backup of either version. Wrong passphrase, an edited file or a
 * file for another network or purpose fail with `INVALID_INPUT`; the error
 * never carries the passphrase or any plaintext.
 */
export async function decryptBackup(text: string, passphrase: string, expect: BackupExpectation): Promise<BackupPayload> {
  checkPassphrase(passphrase);
  let file: Record<string, unknown>;
  try { file = JSON.parse(text) as Record<string, unknown>; } catch { throw notABackup(); }
  if (!file || typeof file !== "object" || file.kind !== BACKUP_KIND) throw notABackup();

  let key: CryptoKey, iv: Uint8Array, ad: Uint8Array, ciphertext: string;
  if (file.version === 2) {
    const f = parseV2(file);
    if (f.network !== expect.networkPassphrase) throw new PrivateError("INVALID_INPUT", "This backup file is for another Stellar network. Nothing was changed.");
    if (!(expect.purposes ?? SHIELDED).includes(f.purpose)) throw new PrivateError("INVALID_INPUT", "This backup file holds another kind of keys. Nothing was changed.");
    const { ciphertext: c, ...head } = f;
    key = await aesKey(await backupKeyBytesV2(passphrase, fromB64(f.kdf.salt), f.kdf));
    iv = fromB64(f.cipher.iv); ad = backupAssociatedDataV2(head); ciphertext = c;
  } else if (file.version === 1) {
    const f = parseV1(file);
    key = await v1Key(passphrase, f);
    iv = fromB64(f.cipher.iv); ad = v1AssociatedData(f); ciphertext = f.ciphertext;
  } else {
    throw notABackup();
  }

  let plain: Uint8Array;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: ad as BufferSource },
      key, fromB64(ciphertext) as BufferSource));
  } catch {
    // No cause: WebCrypto's error says nothing useful and nothing secret, but keep the chain empty on principle.
    throw new PrivateError("INVALID_INPUT", "Wrong passphrase, or the backup file is damaged.");
  }
  let payload: BackupPayload;
  try {
    // A JSON SyntaxError quotes the text it failed on: never let it out.
    payload = JSON.parse(new TextDecoder().decode(plain)) as BackupPayload;
  } catch {
    throw new PrivateError("INVALID_INPUT", "The backup file is damaged.");
  } finally { plain.fill(0); }
  if (!payload || typeof payload.owner !== "string" || typeof payload.databaseKey !== "string"
    || (payload.keySource !== "wallet-message" && typeof payload.deviceSeed !== "string")) {
    throw new PrivateError("INVALID_INPUT", "The backup file is incomplete.");
  }
  return payload;
}
