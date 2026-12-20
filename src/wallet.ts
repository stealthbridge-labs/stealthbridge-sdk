/**
 * Pure offline SEP-23 / CAP-84 Stellar StrKey validation and parsing.
 * Supports G... (Ed25519 account), C... (Soroban contract),
 * M... (muxed classic account), and W... (CAP-84 muxed contract).
 * Never signs transactions, accesses private keys, or claims account authority.
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const VERSION_G = 6 << 3;
const VERSION_C = 2 << 3;
const VERSION_M = 12 << 3;
const VERSION_W = 22 << 3;
const CLASSIC_PATTERN = /^G[A-Z2-7]{55}$/;
const CONTRACT_PATTERN = /^C[A-Z2-7]{55}$/;
const MUXED_CLASSIC_PATTERN = /^M[A-Z2-7]{68}$/;
const MUXED_CONTRACT_PATTERN = /^W[A-Z2-7]{68}$/;

/** The kinds of Stellar address this SDK recognises. */
export type StellarAddressKind =
  | "classic"
  | "muxed-classic"
  | "contract"
  | "muxed-contract";

/** A valid Stellar address and its kind. */
export interface ParsedStellarAddress {
  address: string;
  kind: StellarAddressKind;
  baseAddress: string;
  muxedId: string | null;
}

function crc16XModem(bytes: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]! << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function decodeStrKey(address: string, expectedVersion: number, payloadLength: number): Uint8Array | null {
  const totalBytes = 1 + payloadLength + 2;
  const decoded = new Uint8Array(totalBytes);
  let accumulator = 0;
  let bits = 0;
  let offset = 0;
  for (const char of address) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) return null;
    accumulator = (accumulator << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      if (offset >= totalBytes) return null;
      decoded[offset++] = (accumulator >>> bits) & 0xff;
      accumulator &= (1 << bits) - 1;
    }
  }
  const expectedUnusedBits = (address.length * 5) % 8;
  // CAP-84 / SEP-23 require unused Base32 trailing bits to be zero so encoding is unique.
  if (offset !== totalBytes || bits !== expectedUnusedBits || accumulator !== 0) return null;
  if (decoded[0] !== expectedVersion) return null;
  const crcOffset = totalBytes - 2;
  const expectedCrc = crc16XModem(decoded.subarray(0, crcOffset));
  const actualCrc = decoded[crcOffset]! | (decoded[crcOffset + 1]! << 8);
  return actualCrc === expectedCrc ? decoded.subarray(1, 1 + payloadLength) : null;
}

function encodeStrKey32(version: number, payload32: Uint8Array): string {
  const raw = new Uint8Array(35);
  raw[0] = version;
  raw.set(payload32, 1);
  const crc = crc16XModem(raw.subarray(0, 33));
  raw[33] = crc & 0xff;
  raw[34] = (crc >>> 8) & 0xff;
  let out = "";
  let accumulator = 0;
  let bits = 0;
  for (const byte of raw) {
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(accumulator >>> bits) & 31]!;
    }
  }
  return out;
}

/** G… account StrKey for a 32-byte Ed25519 public key. */
export function encodeAccountAddress(publicKey32: Uint8Array): string | null {
  return publicKey32.length === 32 ? encodeStrKey32(VERSION_G, publicKey32) : null;
}

/** C… contract StrKey for a 32-byte contract id. */
export function encodeContractAddress(id32: Uint8Array): string | null {
  return id32.length === 32 ? encodeStrKey32(2 << 3, id32) : null;
}

function readUint64Be(bytes: Uint8Array): string {
  let id = 0n;
  for (let i = 0; i < 8; i++) {
    id = (id << 8n) | BigInt(bytes[i]!);
  }
  return id.toString();
}

/** The address if it is a valid `G…` account, otherwise null. Surrounding spaces are removed. */
export function canonicalStellarAccountAddress(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const address = raw.trim().toUpperCase();
  if (!CLASSIC_PATTERN.test(address)) return null;
  return decodeStrKey(address, VERSION_G, 32) ? address : null;
}

/** The address if it is a valid muxed `M…` account, otherwise null. */
export function canonicalMuxedAccountAddress(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const address = raw.trim().toUpperCase();
  if (!MUXED_CLASSIC_PATTERN.test(address)) return null;
  return decodeStrKey(address, VERSION_M, 40) ? address : null;
}

/** The address if it is a valid muxed contract address, otherwise null. */
export function canonicalMuxedContractAddress(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const address = raw.trim().toUpperCase();
  if (!MUXED_CONTRACT_PATTERN.test(address)) return null;
  return decodeStrKey(address, VERSION_W, 40) ? address : null;
}

/** The address and its kind, or null when it isn't a valid Stellar address. */
export function parseStellarAddress(raw: unknown): ParsedStellarAddress | null {
  if (typeof raw !== "string" || raw.length > 128) return null;
  const address = raw.trim().toUpperCase();
  if (CLASSIC_PATTERN.test(address) && decodeStrKey(address, VERSION_G, 32)) {
    return { address, kind: "classic", baseAddress: address, muxedId: null };
  }
  if (CONTRACT_PATTERN.test(address) && decodeStrKey(address, VERSION_C, 32)) {
    return { address, kind: "contract", baseAddress: address, muxedId: null };
  }
  if (MUXED_CLASSIC_PATTERN.test(address)) {
    const payload = decodeStrKey(address, VERSION_M, 40);
    if (!payload) return null;
    return {
      address,
      kind: "muxed-classic",
      baseAddress: encodeStrKey32(VERSION_G, payload.subarray(0, 32)),
      muxedId: readUint64Be(payload.subarray(32, 40)),
    };
  }
  if (MUXED_CONTRACT_PATTERN.test(address)) {
    const payload = decodeStrKey(address, VERSION_W, 40);
    if (!payload) return null;
    return {
      address,
      kind: "muxed-contract",
      baseAddress: encodeStrKey32(VERSION_C, payload.subarray(0, 32)),
      muxedId: readUint64Be(payload.subarray(32, 40)),
    };
  }
  return null;
}

const STRKEY_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Raw 32-byte payload of a canonical G… or C… StrKey (checksum verified). */
export function strkeyPayload(address: string): { kind: "G" | "C"; bytes: Uint8Array } | null {
  if (typeof address !== "string" || !/^[GC][A-Z2-7]{55}$/.test(address)) return null;
  const out: number[] = [];
  let acc = 0, bits = 0;
  for (const ch of address) {
    acc = (acc << 5) | STRKEY_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); acc &= (1 << bits) - 1; }
  }
  if (out.length !== 35) return null;
  const version = address[0] === "G" ? 6 << 3 : 2 << 3;
  if (out[0] !== version) return null;
  let crc = 0;
  for (const b of out.slice(0, 33)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  if (out[33] !== (crc & 255) || out[34] !== crc >> 8) return null;
  const bytes = new Uint8Array(out.slice(1, 33));
  // Canonical form only: re-encoding must give back the same text.
  const again = address[0] === "C" ? encodeContractAddress(bytes) : encodeStrKey32(6 << 3, bytes);
  return again === address ? { kind: address[0] as "G" | "C", bytes } : null;
}

/** Checksummed, canonical C… contract address. */
export function isContractAddress(value: unknown): value is string {
  return typeof value === "string" && strkeyPayload(value)?.kind === "C";
}
