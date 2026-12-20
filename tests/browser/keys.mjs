// Key handling in real browser engines: two tabs that start at once on a fresh
// profile agree on one wrapping key, that key can't be exported, device keys
// sign, and a backup opens again. No network, no wallet, throwaway keys.
//
//   npm --prefix tests/browser ci && npm run build
//   node tests/browser/keys.mjs [chromium firefox webkit]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const playwright = createRequire(path.join(here, "package.json"))("playwright");
const engines = process.argv.slice(2).length ? process.argv.slice(2) : ["chromium", "firefox", "webkit"];
const ROUNDS = 40;

const { outputFiles } = await build({
  stdin: { resolveDir: path.join(here, "../../dist/private"), contents: `
    export { IndexedDbKeyStore, sealSecret, openSecret } from "./keystore.js";
    export { deviceIdentity, newDeviceSeed } from "./device-key.js";
    export { encryptBackup, decryptBackup } from "./backup.js";` },
  bundle: true, format: "iife", globalName: "keys", write: false, platform: "browser", target: "es2022",
});
const server = createServer((req, res) => {
  const script = req.url === "/keys.js";
  res.writeHead(200, { "content-type": script ? "text/javascript" : "text/html" });
  res.end(script ? outputFiles[0].text : "<!doctype html><title>keys</title><script src=/keys.js></script>");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;

async function check(name) {
  const browser = await playwright[name].launch();
  try {
    const context = await browser.newContext();
    const tabs = await Promise.all([context.newPage(), context.newPage()]);
    await Promise.all(tabs.map((t) => t.goto(url)));
    // Both tabs wait for the same moment, then seal their own secret in the same new store.
    const at = Date.now() + 1000;
    await Promise.all(tabs.map((t, i) => t.evaluate(async ({ at, i, rounds }) => {
      for (let r = 0; r < rounds; r++) {
        const start = at + r * 50;
        while (Date.now() < start) await new Promise((f) => setTimeout(f, 0));
        await keys.sealSecret(new keys.IndexedDbKeyStore(`race-${r}`), `tab-${i}`, new Uint8Array(32).fill(i + 1));
      }
    }, { at, i, rounds: ROUNDS })));
    const third = await context.newPage();
    await third.goto(url);
    const unreadable = await third.evaluate(async (rounds) => {
      const bad = [];
      for (let r = 0; r < rounds; r++) for (const i of [0, 1]) {
        const opened = await keys.openSecret(new keys.IndexedDbKeyStore(`race-${r}`), `tab-${i}`).catch(() => null);
        if (!opened || opened.length !== 32 || opened.some((b) => b !== i + 1)) bad.push(`round ${r}, tab ${i}`);
      }
      return bad;
    }, ROUNDS);
    assert.deepEqual(unreadable, [], "a secret was sealed under a key another tab replaced");

    const result = await third.evaluate(async () => {
      const wrapping = await new keys.IndexedDbKeyStore("race-0").get("wrapping-key");
      const exported = await crypto.subtle.exportKey("raw", wrapping).then(() => true, () => false);
      const id = await keys.deviceIdentity(keys.newDeviceSeed());
      const signature = await id.signMessage("hello");
      const networkPassphrase = "Test SDF Network ; September 2015";
      const payload = { owner: id.address, wallet: id.address, keySource: "device-key", deviceSeed: btoa("s".repeat(32)), databaseKey: btoa("k".repeat(32)), createdAt: new Date().toISOString() };
      const started = performance.now();
      const file = await keys.encryptBackup(payload, "correct horse battery", { networkPassphrase, purpose: "wallet-keys" });
      const ms = Math.round(performance.now() - started);
      const back = await keys.decryptBackup(file, "correct horse battery", { networkPassphrase, purpose: "wallet-keys" });
      const wrong = await keys.decryptBackup(file, "another passphrase", { networkPassphrase, purpose: "wallet-keys" }).then(() => "opened", (e) => e.code);
      return { extractable: wrapping.extractable, exported, signed: typeof signature === "string" && signature.length > 80, same: back.owner === payload.owner && back.databaseKey === payload.databaseKey && back.deviceSeed === payload.deviceSeed, wrong, ms };
    });
    const { ms, ...facts } = result;
    assert.deepEqual(facts, { extractable: false, exported: false, signed: true, same: true, wrong: "INVALID_INPUT" });
    console.log(`${name} ${browser.version()}: ${ROUNDS} two-tab races ok, keys not exportable, backup opens again (made in ${ms} ms)`);
  } finally { await browser.close(); }
}
let failed = false;
for (const name of engines) await check(name).catch((e) => { failed = true; console.error(`${name}: ${e.message}`); });
server.close();
process.exit(failed ? 1 : 0);
