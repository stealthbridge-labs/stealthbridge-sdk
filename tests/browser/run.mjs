// Browser E2E + proving benchmark for @stealthbridge/sdk/private against a
// local quickstart with the pinned SPP deployment (stealthbridge-contracts
// scripts/spp_e2e.sh local). Disposable friendbot keys only; nothing touches
// Testnet.
//
//   npm --prefix tests/browser ci && npm run build
//   node tests/browser/run.mjs <deployments.json> [--modes plain,isolated,dip] [--profiles desktop,mobile] [--out results.json]
//
// Profiles: desktop = all cores; mobile = Chromium pinned to 2 CPU cores
// (taskset) with 4x CPU throttling on the page, a 412x915 touch viewport.
// Memory = peak resident set size of the whole browser process tree.
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import * as StellarSdk from "@stellar/stellar-sdk";
import { startServer, startWalletOrigin } from "./server.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const deploymentPath = args[0];
if (!deploymentPath) throw new Error("usage: run.mjs <deployments.json> [--modes …] [--profiles …] [--out file]");
const modes = opt("modes", "plain,isolated,dip").split(",");
const profiles = opt("profiles", "desktop,mobile").split(",");
const outFile = opt("out", path.join(HERE, "results.json"));
const QUICKSTART = "http://127.0.0.1:8000";
const PASSPHRASE = "Standalone Network ; February 2017";

const deployment = JSON.parse(await readFile(deploymentPath, "utf8"));
const circuitLock = JSON.parse(await readFile(path.join(path.dirname(deploymentPath), "circuits.json"), "utf8"));
const pool = deployment.pools.find((p) => p.asset.kind === "native" && p.enabled)?.poolContractId;
if (!pool) throw new Error("no enabled native pool in the deployment");
const setup = { deployment, circuitLock, pool, networkPassphrase: PASSPHRASE };

await build({
  entryPoints: [path.join(HERE, "page.mjs")], bundle: true, format: "esm", outfile: path.join(HERE, "app.js"),
  external: ["stellar-private-payments", "@creit-tech/*"], logLevel: "warning",
});

async function fund() {
  const kp = StellarSdk.Keypair.random();
  const r = await fetch(`${QUICKSTART}/friendbot?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`friendbot ${r.status}`);
  return kp;
}

/** Peak RSS (KiB) of every process whose command line names this profile directory. */
function memorySampler(marker) {
  let peak = 0;
  const sample = () => {
    try {
      const out = execFileSync("ps", ["-eo", "rss=,args="], { encoding: "utf8", maxBuffer: 1 << 24 });
      const total = out.split("\n").filter((l) => l.includes(marker)).reduce((s, l) => s + Number(l.trim().split(/\s+/)[0] || 0), 0);
      peak = Math.max(peak, total);
    } catch { /* ps raced a process exit */ }
  };
  const timer = setInterval(sample, 200);
  return { reset() { peak = 0; sample(); }, peakMiB: () => Math.round(peak / 1024), stop: () => clearInterval(timer) };
}

async function openBrowser(profile, dir, port) {
  const launch = { headless: true, args: ["--enable-features=DocumentIsolationPolicy"] };
  if (profile === "mobile") {
    // Pin the browser to two cores, as a mid-range phone has few fast cores.
    const wrapper = path.join(dir, "..", `chrome-2cores-${path.basename(dir)}.sh`);
    await writeFile(wrapper, `#!/bin/sh\nexec taskset -c 0,1 "${chromium.executablePath()}" "$@"\n`, { mode: 0o755 });
    launch.executablePath = wrapper;
  }
  const ctx = await chromium.launchPersistentContext(dir, {
    ...launch,
    ...(profile === "mobile" ? { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.6 } : {}),
  });
  const page = ctx.pages()[0] ?? await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") console.error(`  [page] ${m.text().slice(0, 300)}`); });
  page.on("requestfailed", (r) => console.error(`  [net] ${r.failure()?.errorText} ${r.url().slice(0, 200)}`));
  if (profile === "mobile") {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => document.title === "ready", null, { timeout: 60_000 });
  return { ctx, page };
}

const results = { startedAt: new Date().toISOString(), cpu: execFileSync("sh", ["-c", "grep -m1 'model name' /proc/cpuinfo | cut -d: -f2; nproc"], { encoding: "utf8" }).trim().replace(/\n/, " / cores: "), runs: [], probes: {}, vectors: {}, deviceKey: null };
const walletOrigin = await startWalletOrigin(18999);
let port = 18100;

for (const mode of modes) {
  const server = await startServer({ mode, port: ++port });
  for (const profile of profiles) {
    const run = { mode, profile, ok: false, steps: {} };
    results.runs.push(run);
    const base = await mkdtemp(path.join(tmpdir(), "sb-harness-"));
    const bobDir = path.join(base, "bob"), aliceDir = path.join(base, "alice");
    const memBob = memorySampler(bobDir), memAlice = memorySampler(aliceDir);
    try {
      const [alice, bob] = await Promise.all([fund(), fund()]);
      console.log(`== ${mode}/${profile}: alice ${alice.publicKey()} bob ${bob.publicKey()}`);

      let { ctx, page } = await openBrowser(profile, bobDir, port);
      const bobConnect = await page.evaluate((a) => window.harness.connect(a), { secret: bob.secret(), setup });
      run.isolated = bobConnect.isolated; run.prover = bobConnect.prover;
      const bobAddress = await page.evaluate(() => window.harness.call("getShieldedAddress"));
      if (mode === modes[0] && profile === profiles[0]) results.probes[mode] = await page.evaluate((o) => window.harness.walletProbe(o), "http://127.0.0.1:18999");
      await ctx.close();

      ({ ctx, page } = await openBrowser(profile, aliceDir, port));
      const aliceConnect = await page.evaluate((a) => window.harness.connect(a), { secret: alice.secret(), setup });
      run.steps.connect = { ms: Math.round(aliceConnect.connectMs), keySource: aliceConnect.caps.keySource };
      results.probes[mode] ??= await page.evaluate((o) => window.harness.walletProbe(o), "http://127.0.0.1:18999");
      if (!run.steps.register && mode === "plain" && profile === "desktop") {
        memAlice.reset();
        const r = await page.evaluate(() => window.harness.op("register"));
        run.steps.register = { ms: Math.round(r.totalMs), provingMs: r.provingMs && Math.round(r.provingMs), txHash: r.receipt.txHash, peakMiB: memAlice.peakMiB() };
      }
      for (const [name, argv] of [["shield", ["XLM", "5"]], ["sendPrivately", [bobAddress.value, "XLM", "2"]]]) {
        memAlice.reset();
        const r = await page.evaluate(([n, a]) => window.harness.op(n, ...a), [name, argv]);
        run.steps[name] = { ms: Math.round(r.totalMs), provingMs: r.provingMs && Math.round(r.provingMs), txHash: r.receipt.txHash, ledger: r.receipt.ledger, peakMiB: memAlice.peakMiB(), stages: r.stages.map((s) => s.stage).filter((s, i, a) => s !== a[i - 1]) };
        console.log(`  ${name}: ${run.steps[name].ms} ms (proving ${run.steps[name].provingMs} ms), ${run.steps[name].peakMiB} MiB, tx ${run.steps[name].txHash}`);
      }
      run.steps.aliceBalances = await page.evaluate(() => window.harness.call("balances"));
      await ctx.close();

      ({ ctx, page } = await openBrowser(profile, bobDir, port));
      await page.evaluate((a) => window.harness.connect(a), { secret: bob.secret(), setup });
      const synced = await page.evaluate(() => window.harness.call("sync"));
      const balances = await page.evaluate(() => window.harness.call("balances"));
      run.steps.receive = { newReceipts: synced.newReceipts, private: balances.private };
      if (!balances.private.some((b) => b.asset === "XLM" && b.amount === "2")) throw new Error(`bob's private balance is ${JSON.stringify(balances.private)}, expected 2 XLM`);
      memBob.reset();
      const w = await page.evaluate((to) => window.harness.op("withdraw", to, "XLM", "1"), bob.publicKey());
      run.steps.withdraw = { ms: Math.round(w.totalMs), provingMs: w.provingMs && Math.round(w.provingMs), txHash: w.receipt.txHash, ledger: w.receipt.ledger, peakMiB: memBob.peakMiB() };
      console.log(`  withdraw: ${run.steps.withdraw.ms} ms (proving ${run.steps.withdraw.provingMs} ms), ${run.steps.withdraw.peakMiB} MiB, tx ${run.steps.withdraw.txHash}`);
      run.steps.receipts = (await page.evaluate(() => window.harness.call("receipts"))).map((r) => ({ kind: r.kind, amount: r.amount, txHash: r.txHash, rows: r.rows }));
      await ctx.close();
      run.ok = true;
    } catch (e) {
      run.error = String(e?.message ?? e).slice(0, 2000);
      console.error(`  FAILED: ${run.error}`);
    } finally {
      memAlice.stop(); memBob.stop();
      await rm(base, { recursive: true, force: true });
      await writeFile(outFile, JSON.stringify(results, null, 2));
    }
  }
  server.close();
}

// Device-key path (wallet without SEP-53) and the fixed key vector, once.
{
  const server = await startServer({ mode: "plain", port: ++port });
  const base = await mkdtemp(path.join(tmpdir(), "sb-harness-"));
  try {
    const wallet = await fund();
    const { ctx, page } = await openBrowser("desktop", path.join(base, "dev"), port);
    const c = await page.evaluate((a) => window.harness.connect(a), { secret: wallet.secret(), deviceKey: true, setup });
    const addr = await page.evaluate(() => window.harness.call("getShieldedAddress"));
    const s = await page.evaluate(() => window.harness.op("shield", "XLM", "1"));
    const backup = await page.evaluate(async () => (await window.harness.call("backupKeys", "a long test passphrase")).size);
    results.deviceKey = { keySource: c.caps.keySource, owner: addr.owner, wallet: wallet.publicKey(), ownerDiffers: addr.owner !== wallet.publicKey(), shieldTx: s.receipt.txHash, backupBytes: backup };
    console.log(`device-key: ${JSON.stringify(results.deviceKey)}`);
    await ctx.close();

    // Fixed TEST-ONLY seed (32 x 0x01): browser WASM keys vs the native CLI's `spp keys`.
    const vec = StellarSdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1));
    await fetch(`${QUICKSTART}/friendbot?addr=${vec.publicKey()}`);
    const v = await openBrowser("desktop", path.join(base, "vec"), port);
    await v.page.evaluate((a) => window.harness.connect(a), { secret: vec.secret(), setup });
    const keys = await v.page.evaluate(() => window.harness.call("getShieldedAddress"));
    results.vectors = { address: vec.publicKey(), browser: keys.value };
    await v.ctx.close();
  } catch (e) {
    results.deviceKeyError = String(e?.message ?? e).slice(0, 2000);
    console.error(`device-key/vector FAILED: ${results.deviceKeyError}`);
  } finally {
    await rm(base, { recursive: true, force: true });
    server.close();
  }
}
walletOrigin.close();
await writeFile(outFile, JSON.stringify(results, null, 2));
console.log(`results: ${outFile}`);
process.exit(results.runs.every((r) => r.ok) && results.deviceKey ? 0 : 1);
