import assert from "node:assert/strict";
import { realpath, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const fixtureRoot = await realpath(process.cwd());
const resolvedEntry = await realpath(fileURLToPath(import.meta.resolve("@stealthbridge/sdk")));
const installedPackageRoot = await realpath(
  path.join(fixtureRoot, "node_modules", "@stealthbridge", "sdk")
);

assert.equal(resolvedEntry, path.join(installedPackageRoot, "dist", "index.js"));
assert.ok(resolvedEntry.startsWith(`${installedPackageRoot}${path.sep}`));
assert.equal(resolvedEntry.includes(`${path.sep}src${path.sep}`), false);

const packageJson = JSON.parse(
  await readFile(path.join(installedPackageRoot, "package.json"), "utf8")
);
assert.equal(packageJson.name, "@stealthbridge/sdk");
assert.match(packageJson.version, /^0\.5\.0(?:-[0-9A-Za-z.-]+)?$/);
assert.equal(packageJson.exports["."].import, "./dist/index.js");
// The only runtime dependencies, reviewed and pinned exactly (PRIVACY-MODEL.md): blind RSA for relay tokens, Argon2id for key backups.
assert.deepEqual(packageJson.dependencies, { "@cloudflare/blindrsa-ts": "0.4.6", "@noble/hashes": "2.5.0" });
const argon2 = await realpath(fileURLToPath(import.meta.resolve("@noble/hashes/argon2.js")));
assert.ok(argon2.startsWith(`${fixtureRoot}${path.sep}node_modules${path.sep}`), "@noble/hashes resolves from the consumer's lockfile install");

const sdk = await import(resolvedEntry);
assert.match(sdk.SDK_VERSION, /^0\.5\.0(?:-[0-9A-Za-z.-]+)?$/);
const browserClient = sdk.createBrowserBridgeClient();
assert.ok(browserClient instanceof sdk.StealthBridgeClient);
assert.equal(typeof browserClient.network, "function");
assert.equal(typeof browserClient.featureReadiness, "function");
assert.equal("corridors" in browserClient, false);
assert.equal(typeof browserClient.readiness, "function");
assert.equal(typeof browserClient.health, "function");
assert.equal(typeof browserClient.transaction, "function");
assert.equal("send" in browserClient, false);
assert.equal("sign" in browserClient, false);
assert.equal("execute" in browserClient, false);
assert.equal("withdraw" in browserClient, false);

console.log(`Next.js fixture resolved packed SDK entry: ${resolvedEntry}`);
