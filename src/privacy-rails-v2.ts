/**
 * The two StealthBridge privacy rails as separate, typed capabilities
 * (workspace ADR-0007). Values mirror the canonical lock in
 * stealthbridge-contracts `integrations/privacy-dependency-lock.v2.json`
 * (CI fails on drift: scripts/check-privacy-lock.mjs).
 *
 * There is deliberately no `privateTransfer()`: Personal (shielded pool) and
 * Business (confidential token) hide different things, have different
 * lifecycles and fail differently. Draft encryption and public Stellar
 * transfers are not privacy rails at all.
 *
 * Release status is per network (workspace CLAUDE.md §3): NO_GO means no
 * mainnet and no real value, never "no Testnet". The Personal rail runs on
 * Testnet with test assets; mainnet stays refused for both rails until the lock
 * records GO. The Business rail is not built yet, so it is refused everywhere.
 */

export type PrivacyRailId = "personal-shielded-pool" | "business-confidential-token";
/** Who can see one part of a payment. */
export type Visibility = "public" | "hidden" | "auditor-only" | "operator-visible";
/** The networks a rail is released for, each on its own. */
export type RailNetwork = "testnet" | "mainnet";
/** Per-network release state, mirrored from the canonical lock's `release` field. */
export interface RailRelease {
  readonly testnet: "enabled-test-assets" | "not-built";
  readonly mainnet: "GO" | "NO_GO";
}

/** What a passive observer of the ledger (and of an indexer) can see, per field. */
export interface DisclosureModel {
  readonly operation: string;
  readonly fields: Readonly<Record<string, Visibility>>;
  readonly notes: readonly string[];
}

/** One of upstream's pinned pools. */
export interface PersonalPool {
  readonly id: string;
  readonly asset: string;
  readonly token: string;
  readonly wasmSha256: string;
  readonly policy: "blocklist";
  readonly globalViewKey: "off" | "traceable" | "viewOnly";
}

const PERSONAL_POOLS: readonly PersonalPool[] = Object.freeze([
  { id: "CCVQ542UHTVJ7IMRH4A4X5IPPY5FTOHONQLFXBKRAOTSQBIIBW7RR3ZI", asset: "XLM", token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", wasmSha256: "12f113fd0c65d9270b2b0d1f140228ceaa2534fa2f8da595336aa4db96848fa1", policy: "blocklist", globalViewKey: "off" },
  { id: "CAVKVIEFOC4B3AZA5MSU4MJH2V7ULR2BDUJSVKHK7V34YSAOTWH7TOOE", asset: "XLM", token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", wasmSha256: "5085a0c3adc7d2b85bc280be3c170dd044d5389c5730d5b20959a5063c037b67", policy: "blocklist", globalViewKey: "traceable" },
  { id: "CA4S52TVEJPR22FQ7YOMFJGPSHDZA45CI5A6RFODWZZFGQM7MXATP6VP", asset: "XLM", token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", wasmSha256: "5085a0c3adc7d2b85bc280be3c170dd044d5389c5730d5b20959a5063c037b67", policy: "blocklist", globalViewKey: "viewOnly" },
  { id: "CC3ON5MXB3BC6GIOUG55XKGZWOI6J7D62FROSO7ELUNPP6R2AQMJHLXZ", asset: "EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO", token: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ", wasmSha256: "12f113fd0c65d9270b2b0d1f140228ceaa2534fa2f8da595336aa4db96848fa1", policy: "blocklist", globalViewKey: "off" },
].map((p) => Object.freeze(p as PersonalPool)));

/**
 * A Testnet pool StealthBridge deployed for an asset upstream has no pool for:
 * upstream's pool WASM (same hash as its locked pools) attached to upstream's
 * locked verifier, association-set trees, key registry and kdf domain, so one
 * shielded identity and registration covers both. Mirrors
 * `rails.personal-shielded-pool.stealthbridgePools` in the contracts lock.
 */
export interface StealthBridgePool extends PersonalPool {
  readonly deploymentLedger: number;
  readonly operator: "stealthbridge";
  /** Upstream contracts bound in the pool's constructor; the deployment manifest must name the same. */
  readonly attachedTo: { readonly verifier: string; readonly aspMembership: string; readonly aspNonMembership: string; readonly kdfDomain: string };
}

const STEALTHBRIDGE_POOLS: readonly StealthBridgePool[] = Object.freeze([
  { id: "CAUNYGM7IKHPSSORJ2Z5WJMN27PWDTCXVLOWJIS4PVS7UXX3CF27O2QC", asset: "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5", token: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA", wasmSha256: "12f113fd0c65d9270b2b0d1f140228ceaa2534fa2f8da595336aa4db96848fa1", policy: "blocklist", globalViewKey: "off", deploymentLedger: 6092041, operator: "stealthbridge",
    attachedTo: Object.freeze({ verifier: "CAVJXXERGEV7NB2YHCY4JOGMS4XRLTCHMTS4AZ2FRKYGYRDFMPDDK3QN", aspMembership: "CC26UWXBC4R4BY6ZYVR4AEMO7B3GFFNACTP4INEFBYY6VBLHC6C5Z2IB", aspNonMembership: "CBXH44FMBAFG2BDW45PPGNSHDROBB3TBXHIP76VJRM6EOS5RMGPCBERJ", kdfDomain: "Nethermind" }) },
].map((p) => Object.freeze(p as StealthBridgePool)));

/** The pinned private pools: contracts, code hashes, what each step reveals, and where it may run. */
export const PERSONAL_SHIELDED_POOL = Object.freeze({
  rail: "personal-shielded-pool" as const,
  network: "testnet" as const,
  upstream: "NethermindEth/stellar-private-payments",
  deploymentCommit: "95f1e4590b3ef0bec5d836d2f51d2b47b42e290e",
  proofSystem: "Groth16/BN254 (Circom), Poseidon2",
  trustedSetup: "ceremony (small, best-effort multi-party)" as const,
  pools: PERSONAL_POOLS,
  /** StealthBridge's own Testnet pools (USDC), on upstream's verifier and association sets. */
  stealthbridgePools: STEALTHBRIDGE_POOLS,
  /** Verified by in-process evidence (stealthbridge-contracts integrations/evidence). */
  smartAccountAuthorization: Object.freeze({
    root: "pool.transact(proof, ext_data, sender)",
    depositSubInvocation: "SAC.transfer(sender -> pool, ext_amount)",
    contexts: 2,
  }),
  release: Object.freeze<RailRelease>({ testnet: "enabled-test-assets", mainnet: "NO_GO" }),
  /** Blockers for mainnet and real value. None of them blocks Testnet with test assets. */
  blockers: Object.freeze([
    "Trusted setup is a small, best-effort ceremony; upstream asks for a larger, decentralized one before mainnet.",
    "Upstream code unaudited; pools, admin and association sets operated by a third party.",
    "Durable note and event indexing beyond the ~7-day RPC event window not built.",
    "Upstream test suite not yet re-run at the new pin. The USDC pool is StealthBridge's own Testnet deployment (upstream has none); a production USDC pool is a Phase 5 decision.",
  ]),
  disclosure: Object.freeze<DisclosureModel[]>([
    { operation: "deposit", fields: { depositor: "public", amount: "public", time: "public", feePayer: "public", pool: "public", noteOwner: "hidden" },
      notes: ["A deposit is a public token transfer into the pool; privacy starts inside the pool."] },
    { operation: "shielded-transfer", fields: { sender: "public", recipient: "hidden", amount: "hidden", time: "public", feePayer: "public", transactionPresence: "public", pool: "public" },
      notes: ["Nullifiers, commitments and encrypted outputs are public but unlinkable without keys.", "The submitting account is the pool's public sender: anyone can see that this address made a private payment, not to whom or how much.", "View-key pools (traceable/viewOnly) let the view-key authority see more."] },
    { operation: "withdrawal", fields: { recipient: "public", amount: "public", time: "public", feePayer: "public", noteOrigin: "hidden" },
      notes: ["Timing and amount correlation with earlier deposits can still link users in a small anonymity set."] },
  ]),
});

/** The confidential token rail. Not built; listed so callers can refuse it. */
export const BUSINESS_CONFIDENTIAL_TOKEN = Object.freeze({
  rail: "business-confidential-token" as const,
  network: "testnet" as const,
  upstream: "OpenZeppelin/stellar-contracts",
  upstreamRelease: "v0.8.0 (ddc327eb92d63709436da3a8455f641c2d5476c5)",
  proofSystem: "UltraHonk; Pedersen commitments on Grumpkin",
  trustedSetup: "none (universal SRS)" as const,
  deployments: Object.freeze([] as string[]),
  clientSdk: "none official (specification and conformance vectors only)",
  release: Object.freeze<RailRelease>({ testnet: "not-built", mainnet: "NO_GO" }),
  blockers: Object.freeze([
    "No reviewed client implementation.",
    "No Testnet deployment to integrate against.",
    "Audited at snapshot 2128f11; the release delta and client layer are unaudited.",
  ]),
  disclosure: Object.freeze<DisclosureModel[]>([
    { operation: "confidential-transfer", fields: { sender: "public", recipient: "public", amount: "hidden", balances: "hidden", auditorView: "auditor-only", time: "public" },
      notes: ["Confidentiality, not anonymity: counterparties stay public.", "Registered auditors can decrypt amounts."] },
    { operation: "deposit-or-withdraw", fields: { account: "public", amount: "public", time: "public" },
      notes: ["Moving value into or out of confidential balances is a public edge."] },
  ]),
});

/** Lifecycle of a Personal-rail operation; each state is observable and recoverable. */
export type PersonalOperationState =
  | "keys-required" | "syncing" | "proving" | "awaiting-signature" | "simulating"
  | "submitted" | "confirmed" | "failed";

/** This rail can't run on that network. */
export class PrivacyRailUnavailableError extends Error {
  readonly rail: PrivacyRailId;
  readonly network: RailNetwork;
  readonly blockers: readonly string[];
  constructor(rail: PrivacyRailId, network: RailNetwork, blockers: readonly string[]) {
    const reason = network === "mainnet" ? "mainnet is NO_GO" : "not built for Testnet yet";
    super(`${rail}: ${reason}${blockers[0] ? ` (${blockers[0]})` : ""}`);
    this.name = "PrivacyRailUnavailableError";
    this.rail = rail;
    this.network = network;
    this.blockers = blockers;
  }
}

function spec(rail: PrivacyRailId) {
  return rail === "personal-shielded-pool" ? PERSONAL_SHIELDED_POOL : BUSINESS_CONFIDENTIAL_TOKEN;
}

/** Whether a rail may run on a network. Mainnet needs an explicit GO in the lock; there is no override. */
export function railEnabled(rail: PrivacyRailId, network: RailNetwork): boolean {
  const release = spec(rail).release;
  return network === "testnet" ? release.testnet === "enabled-test-assets" : release.mainnet === "GO";
}

/** Throws unless the rail may run on this network. */
export function assertRailEnabled(rail: PrivacyRailId, network: RailNetwork): void {
  if (network !== "testnet" && network !== "mainnet") throw new TypeError("network must be testnet or mainnet");
  if (!railEnabled(rail, network)) throw new PrivacyRailUnavailableError(rail, network, spec(rail).blockers);
}

/** The pinned pool with this contract id, or null. */
export function personalPool(id: string): PersonalPool | null {
  return PERSONAL_POOLS.find((p) => p.id === id) ?? null;
}

/** What one operation of a rail reveals, or null for an unknown operation. */
export function disclosureFor(rail: PrivacyRailId, operation: string): DisclosureModel | null {
  return spec(rail).disclosure.find((d) => d.operation === operation) ?? null;
}
