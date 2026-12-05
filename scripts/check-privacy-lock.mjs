// Cross-repository check: the SDK's privacy rail pins and per-network release
// state must equal the canonical lock in stealthbridge-contracts
// (integrations/privacy-dependency-lock.v2.json). Reads a public GitHub file
// (or PRIVACY_LOCK_FILE); never runs in `npm test`.
import { PERSONAL_SHIELDED_POOL, BUSINESS_CONFIDENTIAL_TOKEN } from "../dist/privacy-rails-v2.js";
import { ownPoolDrift } from "./own-pool-drift.mjs";

const ref = process.env.PRIVACY_LOCK_REF ?? "main";
const url = `https://raw.githubusercontent.com/stealthbridge-labs/stealthbridge-contracts/${ref}/integrations/privacy-dependency-lock.v2.json`;
let lock;
if (process.env.PRIVACY_LOCK_FILE) {
  const { readFile } = await import("node:fs/promises");
  lock = JSON.parse(await readFile(process.env.PRIVACY_LOCK_FILE, "utf8"));
} else {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`could not read the canonical privacy lock (${res.status})`);
  lock = await res.json();
}
if (lock.schemaVersion !== 2 || lock.canonical !== true) throw new Error("not the canonical v2 lock");

const failures = [];
const lockPersonal = lock.rails["personal-shielded-pool"];
const lockBusiness = lock.rails["business-confidential-token"];
for (const [name, sdk, l] of [["personal", PERSONAL_SHIELDED_POOL, lockPersonal], ["business", BUSINESS_CONFIDENTIAL_TOKEN, lockBusiness]]) {
  if (!l.release) { failures.push(`${name}: lock has no per-network release`); continue; }
  for (const network of ["testnet", "mainnet"])
    if (sdk.release[network] !== l.release[network]) failures.push(`${name} ${network}: SDK ${sdk.release[network]} != lock ${l.release[network]}`);
  if (sdk.release.mainnet === "GO" && l.blockers.length > 0) failures.push(`${name}: mainnet GO while the lock lists blockers`);
}
const lockedPools = lockPersonal.testnetDeployment.contracts.filter((c) => c.role === "pool");
const sdkPools = PERSONAL_SHIELDED_POOL.pools;
if (sdkPools.length !== lockedPools.length) failures.push(`personal pools: SDK ${sdkPools.length} vs lock ${lockedPools.length}`);
for (const c of lockedPools) {
  const p = sdkPools.find((x) => x.id === c.id);
  if (!p) failures.push(`personal pool ${c.id} missing from the SDK`);
  else if (p.wasmSha256 !== c.wasmSha256) failures.push(`personal pool ${c.id} wasm ${p.wasmSha256} != lock ${c.wasmSha256}`);
}
// StealthBridge's own Testnet pools (USDC).
failures.push(...ownPoolDrift(lockPersonal, PERSONAL_SHIELDED_POOL));
if (PERSONAL_SHIELDED_POOL.deploymentCommit !== lockPersonal.upstream.deploymentCommit) failures.push("personal deploymentCommit drift");
if (!BUSINESS_CONFIDENTIAL_TOKEN.upstreamRelease.includes(lockBusiness.upstream.commit)) failures.push("business upstream release drift");

// The vendored copy used by `npm test` must equal the live lock.
{
  const { readFile } = await import("node:fs/promises");
  const vendored = JSON.parse(await readFile(new URL("../tests/fixtures/privacy-dependency-lock.v2.json", import.meta.url), "utf8"));
  if (JSON.stringify(vendored) !== JSON.stringify(lock)) failures.push("tests/fixtures/privacy-dependency-lock.v2.json differs from the canonical lock; copy it again");
}
const { UPSTREAM_PIN } = await import("../dist/private/index.js");
const npmLock = lockPersonal.upstream.npmClient;
for (const [k, l] of [["version", npmLock.version], ["integrity", npmLock.integrity], ["commit", npmLock.provenanceCommit]])
  if (UPSTREAM_PIN[k] !== l) failures.push(`upstream client ${k}: SDK ${UPSTREAM_PIN[k]} != lock ${l}`);

if (failures.length) {
  console.error("Privacy pin drift between the SDK and the canonical lock:\n- " + failures.join("\n- "));
  process.exit(1);
}
console.log(`SDK privacy pins match the canonical lock (${ref}): Personal testnet=${lockPersonal.release.testnet}, mainnet=${lockPersonal.release.mainnet}`);
