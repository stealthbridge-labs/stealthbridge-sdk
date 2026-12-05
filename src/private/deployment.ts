/**
 * Testnet deployment manifest for the private client: upstream's
 * deployments.json (pinned commit) plus StealthBridge's own pools for assets
 * upstream has no pool for (USDC). Our pools run upstream's pool WASM on
 * upstream's verifier, association-set trees, key registry and kdf domain, so
 * one shielded identity covers every pool.
 */
import { PERSONAL_SHIELDED_POOL } from "../privacy-rails-v2.js";
import type { DeploymentConfig } from "./client.js";
import { PrivateError } from "./errors.js";
import type { PrivateAsset } from "./types.js";

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const code = (asset: string) => asset.split(":")[0] as PrivateAsset;
const plain = PERSONAL_SHIELDED_POOL.pools.filter((p) => p.globalViewKey === "off");

/** The pool per asset on Testnet: upstream's XLM and EURC pools (no view key), StealthBridge's USDC pool. */
export const TESTNET_POOLS: Readonly<Record<PrivateAsset, string>> = Object.freeze(Object.fromEntries(
  [...plain, ...PERSONAL_SHIELDED_POOL.stealthbridgePools].map((p) => [code(p.asset), p.id]),
) as Record<PrivateAsset, string>);

/**
 * Upstream's Testnet deployments.json with StealthBridge's pools appended in
 * upstream's shape. Refuses a manifest our pools are not attached to (other
 * network, verifier, association sets or kdf domain). Does not modify its input.
 */
export function withStealthBridgePools(upstream: DeploymentConfig): DeploymentConfig {
  const fail = (why: string) => { throw new PrivateError("INVALID_INPUT", `Not upstream's Testnet deployment: ${why}.`); };
  if (upstream.network !== "testnet") fail(`network is "${upstream.network}"`);
  if (upstream.networkPassphrase !== undefined && upstream.networkPassphrase !== TESTNET_PASSPHRASE) fail("wrong network passphrase");
  const verifiers = (upstream.verifiers ?? {}) as Record<string, unknown>;
  const pools = [...upstream.pools];
  for (const p of PERSONAL_SHIELDED_POOL.stealthbridgePools) {
    const a = p.attachedTo;
    if (upstream.kdf_domain !== a.kdfDomain) fail(`kdf domain "${upstream.kdf_domain}" is not "${a.kdfDomain}"`);
    if (verifiers.B !== a.verifier) fail("its verifier is not the one our pools use");
    if (upstream.asp_membership !== a.aspMembership || upstream.asp_non_membership !== a.aspNonMembership) fail("its association sets are not the ones our pools use");
    if (pools.some((x) => x.poolContractId === p.id)) continue;
    const [assetCode, issuer] = p.asset.split(":");
    pools.push({ poolContractId: p.id, tokenContractId: p.token, deploymentLedger: p.deploymentLedger, enabled: true,
      policyFlags: [p.policy], asset: { kind: "classic", code: assetCode!, issuer: issuer! } } as DeploymentConfig["pools"][number]);
  }
  return { ...upstream, pools };
}
