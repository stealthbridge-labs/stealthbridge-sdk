// Same account, same shielded keys. The fixture holds what the pinned
// upstream CLI derives for fixed TEST-ONLY seeds on Testnet; the browser
// harness (tests/browser/run.mjs --network testnet --vectors-only) checks the
// WASM client derives identical keys through the SDK. This test keeps the
// fixture bound to the pin and to the SDK's inputs to that derivation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { deviceIdentity } from "../dist/private/device-key.js";
import { keyDerivationMessage, verifySep53, decodeWalletSignature } from "../dist/private/sep53.js";
import { formatShieldedAddress, parseRecipient, UPSTREAM_PIN } from "../dist/private/index.js";

const fixture = JSON.parse(await readFile(new URL("./fixtures/spp-key-vectors.testnet.json", import.meta.url), "utf8"));

test("vectors were produced by the pinned upstream release", () => {
  assert.equal(fixture.upstream.commit, UPSTREAM_PIN.commit);
  assert.equal(fixture.upstream.cliTag, UPSTREAM_PIN.cliTag);
  assert.equal(fixture.networkPassphrase, "Test SDF Network ; September 2015");
  assert.ok(fixture.vectors.length >= 2);
});

test("each vector's seed is the account the CLI derived for, and its SEP-53 signature verifies", async () => {
  const message = keyDerivationMessage(fixture.kdfDomain, fixture.networkPassphrase);
  for (const v of fixture.vectors) {
    const id = await deviceIdentity(new Uint8Array(32).fill(v.seedByte));
    assert.equal(id.address, v.account);
    // Ed25519 is deterministic: every SEP-53 wallet for this account signs these
    // exact bytes, so the keys below are what any compliant wallet yields.
    assert.equal(await verifySep53(v.account, message, decodeWalletSignature(await id.signMessage(message))), true);
  }
});

test("vectors are distinct, well formed and survive the sbz1 address round trip", () => {
  const notes = new Set();
  for (const v of fixture.vectors) {
    assert.match(v.notePublicKey, /^[0-9a-f]{64}$/);
    assert.match(v.encryptionPublicKey, /^[0-9a-f]+$/);
    notes.add(v.notePublicKey);
    const parsed = parseRecipient(formatShieldedAddress(v.notePublicKey, v.encryptionPublicKey));
    assert.equal(parsed.kind, "keys");
    assert.equal(parsed.notePublicKey, v.notePublicKey);
    assert.equal(parsed.encryptionPublicKey, v.encryptionPublicKey);
  }
  assert.equal(notes.size, fixture.vectors.length);
});
