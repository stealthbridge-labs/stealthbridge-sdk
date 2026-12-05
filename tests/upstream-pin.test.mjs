// The SDK's upstream client pin must equal the canonical privacy lock in
// stealthbridge-contracts. Compares against, in order: PRIVACY_LOCK_FILE, a
// sibling stealthbridge-contracts checkout, or the vendored copy in
// tests/fixtures (CI's check-privacy-lock.mjs keeps that copy equal to the
// contracts repo's main).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UPSTREAM_PIN } from "../dist/private/index.js";
import { PERSONAL_SHIELDED_POOL } from "../dist/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const candidates = [process.env.PRIVACY_LOCK_FILE,
  path.join(root, "..", "stealthbridge-contracts", "integrations", "privacy-dependency-lock.v2.json"),
  path.join(root, "tests", "fixtures", "privacy-dependency-lock.v2.json")].filter(Boolean);
const lockPath = candidates.find((p) => existsSync(p));
const lock = JSON.parse(readFileSync(lockPath, "utf8"));
const json = (p) => JSON.parse(readFileSync(path.join(root, p), "utf8"));

export function pinDrift(lock, pin, pkg, harnessPkg, harnessLock, rail) {
  const up = lock.rails["personal-shielded-pool"].upstream;
  const out = [];
  const eq = (what, sdk, l) => { if (sdk !== l) out.push(`${what}: SDK ${sdk} != lock ${l}`); };
  eq("npm package", pin.package, up.npmClient.package);
  eq("npm version", pin.version, up.npmClient.version);
  eq("npm integrity", pin.integrity, up.npmClient.integrity);
  eq("provenance commit", pin.commit, up.npmClient.provenanceCommit);
  eq("CLI release commit", pin.commit, up.cliRelease.commit);
  eq("CLI tag", pin.cliTag, up.cliRelease.tag);
  eq("deployment commit", rail.deploymentCommit, up.deploymentCommit);
  eq("peerDependency", pkg.peerDependencies?.[pin.package], up.npmClient.version);
  eq("browser harness dependency", harnessPkg.dependencies?.[pin.package], up.npmClient.version);
  const installed = harnessLock.packages?.[`node_modules/${pin.package}`];
  eq("browser harness lockfile version", installed?.version, up.npmClient.version);
  eq("browser harness lockfile integrity", installed?.integrity, up.npmClient.integrity);
  return out;
}

const args = () => [json("package.json"), json("tests/browser/package.json"), json("tests/browser/package-lock.json"), PERSONAL_SHIELDED_POOL];

test(`upstream client pin equals the canonical privacy lock (${path.relative(root, lockPath)})`, () => {
  assert.deepEqual(pinDrift(lock, UPSTREAM_PIN, ...args()), []);
});

test("a drifted pin is reported", () => {
  const drifted = structuredClone(lock);
  drifted.rails["personal-shielded-pool"].upstream.npmClient.version = "0.4.0";
  drifted.rails["personal-shielded-pool"].upstream.npmClient.provenanceCommit = "cebb972b5872cba3a1cc40bcdfab297168ccc1d7";
  const drift = pinDrift(drifted, UPSTREAM_PIN, ...args());
  assert.ok(drift.some((d) => d.startsWith("npm version")));
  assert.ok(drift.some((d) => d.startsWith("provenance commit")));
});

test("StealthBridge's own pools (USDC) equal the lock's stealthbridgePools", async () => {
  const { ownPoolDrift } = await import("../scripts/own-pool-drift.mjs");
  const personal = lock.rails["personal-shielded-pool"];
  assert.deepEqual(ownPoolDrift(personal, PERSONAL_SHIELDED_POOL), []);
  assert.ok(PERSONAL_SHIELDED_POOL.stealthbridgePools.some((p) => p.asset.startsWith("USDC:")));
  // Drift in any pinned field, or a pool only one side has, is reported.
  const [c] = personal.stealthbridgePools.contracts;
  const drifted = { ...personal, stealthbridgePools: { contracts: [{ ...c, deploymentLedger: c.deploymentLedger + 1, constructor: { ...c.constructor, verifier: "COTHER" } }] } };
  const out = ownPoolDrift(drifted, PERSONAL_SHIELDED_POOL);
  assert.ok(out.some((f) => /deploymentLedger/.test(f)) && out.some((f) => /verifier/.test(f)));
  assert.match(ownPoolDrift({ ...personal, stealthbridgePools: { contracts: [] } }, PERSONAL_SHIELDED_POOL)[0], /SDK 1 vs lock 0/);
});
