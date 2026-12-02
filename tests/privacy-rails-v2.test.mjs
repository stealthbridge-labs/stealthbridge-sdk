import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PERSONAL_SHIELDED_POOL,
  BUSINESS_CONFIDENTIAL_TOKEN,
  assertRailEnabled,
  railEnabled,
  PrivacyRailUnavailableError,
  personalPool,
  disclosureFor,
  strkeyPayload,
} from "../dist/index.js";

test("the Personal rail runs on Testnet and is refused on mainnet (regression: NO_GO used to block Testnet too)", () => {
  assert.doesNotThrow(() => assertRailEnabled("personal-shielded-pool", "testnet"));
  assert.equal(railEnabled("personal-shielded-pool", "testnet"), true);
  assert.throws(() => assertRailEnabled("personal-shielded-pool", "mainnet"),
    (e) => e instanceof PrivacyRailUnavailableError && e.network === "mainnet" && e.blockers.length > 0);
  assert.equal(PERSONAL_SHIELDED_POOL.release.mainnet, "NO_GO");
  assert.equal(PERSONAL_SHIELDED_POOL.release.testnet, "enabled-test-assets");
});

test("the Business rail is not built, so it is refused on both networks", () => {
  for (const network of ["testnet", "mainnet"])
    assert.throws(() => assertRailEnabled("business-confidential-token", network), PrivacyRailUnavailableError);
  assert.equal(BUSINESS_CONFIDENTIAL_TOKEN.release.mainnet, "NO_GO");
});

test("there is no override and no unknown network", () => {
  assert.throws(() => assertRailEnabled("personal-shielded-pool"), TypeError);
  assert.throws(() => assertRailEnabled("personal-shielded-pool", "futurenet"), TypeError);
  assert.ok(Object.isFrozen(PERSONAL_SHIELDED_POOL) && Object.isFrozen(PERSONAL_SHIELDED_POOL.release));
  assert.ok(Object.isFrozen(PERSONAL_SHIELDED_POOL.pools[0]));
});

test("personal pools are the locked Testnet set, with checksummed ids and pinned code", () => {
  assert.equal(PERSONAL_SHIELDED_POOL.pools.length, 4);
  for (const p of PERSONAL_SHIELDED_POOL.pools) {
    assert.equal(strkeyPayload(p.id)?.kind, "C");
    assert.equal(strkeyPayload(p.token)?.kind, "C");
    assert.match(p.wasmSha256, /^[0-9a-f]{64}$/);
  }
  assert.equal(personalPool("CCVQ542UHTVJ7IMRH4A4X5IPPY5FTOHONQLFXBKRAOTSQBIIBW7RR3ZI")?.asset, "XLM");
  assert.equal(personalPool("CBKLEZ3T7EFGQS3OFB4KGAAKEZ3KF2YJTWBOXWKUIKTIFWJ56UF6SNKI"), null, "the superseded pool is not offered");
  assert.equal(PERSONAL_SHIELDED_POOL.trustedSetup, "ceremony (small, best-effort multi-party)");
});

test("disclosure models never call a deposit or withdrawal private, and business never hides counterparties", () => {
  assert.equal(disclosureFor("personal-shielded-pool", "deposit").fields.amount, "public");
  assert.equal(disclosureFor("personal-shielded-pool", "withdrawal").fields.recipient, "public");
  const shielded = disclosureFor("personal-shielded-pool", "shielded-transfer");
  assert.equal(shielded.fields.recipient, "hidden");
  assert.equal(shielded.fields.feePayer, "public");
  assert.equal(shielded.fields.sender, "public", "Phase 1: the connected wallet submits and is the public pool sender");
  assert.ok(shielded.notes.some((n) => /public sender/.test(n)), "the submitting address is public and must be said");
  const conf = disclosureFor("business-confidential-token", "confidential-transfer");
  assert.equal(conf.fields.sender, "public");
  assert.equal(conf.fields.recipient, "public");
  assert.equal(conf.fields.amount, "hidden");
  assert.equal(disclosureFor("personal-shielded-pool", "privateTransfer"), null);
});
