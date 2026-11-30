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
export type Visibility = "public" | "hidden" | "auditor-only" | "operator-visible";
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

export interface PersonalPool {
  readonly id: string;
  readonly asset: string;
  readonly token: string;
  readonly wasmSha256: string;
  readonly policy: "blocklist";
  readonly globalViewKey: "off" | "traceable" | "viewOnly";
}

const PERSONAL_POOLS: readonly PersonalPool[] = Object.freeze([
  { id: "CCW3LL6DAYESXPLCI5XVHYAM2I6XOW7PUAZLXDH4UAVETQN332B5XIHL", asset: "XLM", token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", wasmSha256: "830977a55b6e28ba8388fde5e4ffaa67dba6bbaca5e9d4cd94c2f644bb4c41fb", policy: "blocklist", globalViewKey: "off" },
  { id: "CAJAMQMMM5CMRY6OOHFAZSDN2UXX5ACXGF2VANERZLXWTUMCDICYW6TO", asset: "XLM", token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", wasmSha256: "0b03494796e66c2df3e731a0bfa34c62194d91ef95e409f6d7ba694abe081165", policy: "blocklist", globalViewKey: "traceable" },
  { id: "CAP74XRK6XWUYL2BTVWHUBUPOB5UHXFDRNK6LAFP42RRC7EWYORFSFZH", asset: "XLM", token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", wasmSha256: "0b03494796e66c2df3e731a0bfa34c62194d91ef95e409f6d7ba694abe081165", policy: "blocklist", globalViewKey: "viewOnly" },
  { id: "CBQNV6RSE42CUKGWYCPPWKALTKCQJFDJKGAFYCICZJ7DO6JMCUCZRYWX", asset: "EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO", token: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ", wasmSha256: "830977a55b6e28ba8388fde5e4ffaa67dba6bbaca5e9d4cd94c2f644bb4c41fb", policy: "blocklist", globalViewKey: "off" },
].map((p) => Object.freeze(p as PersonalPool)));

export const PERSONAL_SHIELDED_POOL = Object.freeze({
  rail: "personal-shielded-pool" as const,
  network: "testnet" as const,
  upstream: "NethermindEth/stellar-private-payments",
  deploymentCommit: "25f64658e5c26e0f7aac4b35e68f0fed1507cb83",
  proofSystem: "Groth16/BN254 (Circom), Poseidon2",
  trustedSetup: "local (single party)" as const,
  pools: PERSONAL_POOLS,
  /** Verified by in-process evidence (stealthbridge-contracts integrations/evidence). */
  smartAccountAuthorization: Object.freeze({
    root: "pool.transact(proof, ext_data, sender)",
    depositSubInvocation: "SAC.transfer(sender -> pool, ext_amount)",
    contexts: 2,
  }),
  release: Object.freeze<RailRelease>({ testnet: "enabled-test-assets", mainnet: "NO_GO" }),
  /** Blockers for mainnet and real value. None of them blocks Testnet with test assets. */
  blockers: Object.freeze([
    "Single-party (setup=local) Groth16 trusted setup for every circuit.",
    "Upstream code unaudited; pools, admin and association sets operated by a third party.",
    "Upstream client deposit-flow tests fail at the pinned commit.",
    "Durable note and event indexing beyond the ~7-day RPC event window not built.",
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

export function personalPool(id: string): PersonalPool | null {
  return PERSONAL_POOLS.find((p) => p.id === id) ?? null;
}

export function disclosureFor(rail: PrivacyRailId, operation: string): DisclosureModel | null {
  return spec(rail).disclosure.find((d) => d.operation === operation) ?? null;
}
