/**
 * Before the first proof in a session: the configured pools must still run the
 * code the privacy lock pins. A redeploy, an upgrade or a wrong config would
 * otherwise send a user's note into a contract nobody reviewed.
 *
 * One `getLedgerEntries` call reads every configured pool's instance; each
 * instance names its WASM hash, which must equal the lock's `wasmSha256`.
 * Archived instances (`liveUntilLedgerSeq` 0 or behind the ledger) still run
 * the same code, and a transaction restores them, so they are a warning only.
 */
import { PERSONAL_SHIELDED_POOL } from "../privacy-rails-v2.js";
import { fromB64, toB64, toHex, writeScAddress, XdrReader, XdrWriter } from "../passkey/xdr.js";
import { PrivateError } from "./errors.js";

export type PoolCodeState = "ok" | "archived";
export interface PoolCodeStatus { readonly pool: string; readonly state: PoolCodeState }

type Call = <T>(method: string, params?: unknown) => Promise<T>;

/** The lock's pool code by contract id: upstream's pools and StealthBridge's own. */
export function lockedPoolCode(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of [...PERSONAL_SHIELDED_POOL.pools, ...PERSONAL_SHIELDED_POOL.stealthbridgePools]) out[p.id] = p.wasmSha256;
  return out;
}

/** The ledger key of a contract's instance (persistent `LEDGER_KEY_CONTRACT_INSTANCE`). */
export function instanceKey(contract: string): string {
  const w = new XdrWriter().u32(6); // CONTRACT_DATA
  writeScAddress(w, contract);
  w.u32(20).u32(1); // ScVal LEDGER_KEY_CONTRACT_INSTANCE, PERSISTENT durability
  return toB64(w.bytes());
}

/** The WASM hash in a contract-instance ledger entry, or null if it isn't one. */
export function instanceWasm(entryXdr: string): string | null {
  try {
    const rd = new XdrReader(fromB64(entryXdr));
    if (rd.u32() !== 6) return null; // LedgerEntryData CONTRACT_DATA
    rd.u32(); // ext
    if (rd.u32() !== 1) return null; // ScAddress CONTRACT
    rd.fixed(32);
    if (rd.u32() !== 20) return null; // key: LEDGER_KEY_CONTRACT_INSTANCE
    rd.u32(); // durability
    if (rd.u32() !== 19 || rd.u32() !== 0) return null; // ScVal CONTRACT_INSTANCE, WASM executable
    return toHex(rd.fixed(32));
  } catch {
    return null;
  }
}

const shortId = (id: string) => `${id.slice(0, 6)}…${id.slice(-4)}`;

/**
 * Check every pool against `expected` (contract id → sha256). Refuses with
 * `POOL_CODE_MISMATCH` for a pool the lock doesn't know, a missing instance or
 * different code; returns each pool's state otherwise.
 */
export async function checkPoolCode(call: Call, pools: readonly string[], expected: Readonly<Record<string, string>>): Promise<PoolCodeStatus[]> {
  const ids = [...new Set(pools)];
  const unknown = ids.filter((id) => !expected[id]);
  if (unknown.length) {
    throw new PrivateError("POOL_CODE_MISMATCH", `No pinned code for pool ${unknown.map(shortId).join(", ")}: it isn't in this SDK's privacy lock. Nothing was proved or sent.`);
  }
  const keys = ids.map(instanceKey);
  const r = await call<{ latestLedger?: number; entries?: Array<{ key: string; xdr: string; liveUntilLedgerSeq?: number }> }>("getLedgerEntries", { keys });
  const byKey = new Map((r.entries ?? []).map((e) => [e.key, e]));
  const out: PoolCodeStatus[] = [];
  for (const [i, id] of ids.entries()) {
    const entry = byKey.get(keys[i]!);
    if (!entry) throw new PrivateError("POOL_CODE_MISMATCH", `Pool ${shortId(id)} isn't on the network. Nothing was proved or sent.`);
    const wasm = instanceWasm(entry.xdr);
    if (wasm !== expected[id]) {
      throw new PrivateError("POOL_CODE_MISMATCH", `Pool ${shortId(id)} doesn't run the code this SDK pins (${(wasm ?? "none").slice(0, 12)}… instead of ${expected[id]!.slice(0, 12)}…). Nothing was proved or sent.`);
    }
    const live = entry.liveUntilLedgerSeq ?? 0;
    const archived = live === 0 || (typeof r.latestLedger === "number" && live < r.latestLedger);
    out.push({ pool: id, state: archived ? "archived" : "ok" });
  }
  return out;
}
