// Browser E2E + proving benchmark for @stealthbridge/sdk/private with the
// pinned SPP deployment. Disposable friendbot keys only, created per run.
//
//   npm --prefix tests/browser ci && npm run build
//   node tests/browser/run.mjs <deployments.json> [--network local|testnet] [--pool C…]
//        [--modes plain,isolated,dip,dip-cl] [--profiles desktop,mobile] [--vectors-only] [--out results.json]
//
// local (default): a quickstart on 127.0.0.1:8000 with the contracts deployed
// by stealthbridge-contracts scripts/spp_e2e.sh local. Nothing touches Testnet.
// testnet: the upstream deployments/testnet/deployments.json and the pool
// given with --pool (the one locked in the contracts repo). Runs shield,
// private send, receive and withdraw with two new friendbot keys; skips the
// public-key registration and the device-key/vector checks.
//
// Profiles: desktop = all cores; mobile = a 412x915 touch viewport and the
// whole browser under a cgroup CPU quota (HARNESS_MOBILE_CPU_QUOTA, default
// 25% of one core), or DevTools CPU throttling (HARNESS_MOBILE_THROTTLE=4|6).
// Chromium applies DevTools throttling to pages only ("Operation is only
// supported for pages, not workers", recorded per target in throttledTargets),
// so it does not slow proving: use the cgroup quota as the phone proxy. Memory = peak RSS of the browser's process tree.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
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
const VECTORS_ONLY = args.includes("--vectors-only"); // only the same-keys check: no transactions
const modes = VECTORS_ONLY ? [] : opt("modes", "plain,isolated,dip,dip-cl").split(",");
const profiles = opt("profiles", "desktop,mobile").split(",");
const outFile = opt("out", path.join(HERE, "results.json"));
const NETWORK = opt("network", "local");
const NETS = {
  local: { rpcUrl: "http://127.0.0.1:8000/rpc", horizonUrl: "http://127.0.0.1:8000", friendbot: "http://127.0.0.1:8000/friendbot",
    passphrase: "Standalone Network ; February 2017" },
  testnet: { rpcUrl: "https://soroban-testnet.stellar.org/", horizonUrl: "https://horizon-testnet.stellar.org", friendbot: "https://friendbot.stellar.org",
    passphrase: "Test SDF Network ; September 2015" },
};
const NET = NETS[NETWORK];
if (!NET) throw new Error(`--network must be ${Object.keys(NETS).join(" or ")}`);
const PASSPHRASE = NET.passphrase;

const deployment = JSON.parse(await readFile(deploymentPath, "utf8"));
const circuitLock = JSON.parse(await readFile(path.join(path.dirname(deploymentPath), "circuits.json"), "utf8"));
const pool = opt("pool", null) ?? (NETWORK === "local" ? deployment.pools.find((p) => p.asset.kind === "native" && p.enabled)?.poolContractId : null);
if (!pool) throw new Error(NETWORK === "local" ? "no enabled native pool in the deployment" : "--pool is required on testnet");
if (!deployment.pools.some((p) => p.poolContractId === pool && p.enabled && p.asset.kind === "native")) throw new Error(`${pool} is not an enabled native pool of the deployment`);
if (deployment.networkPassphrase && deployment.networkPassphrase !== PASSPHRASE) throw new Error(`the deployment is for "${deployment.networkPassphrase}", not ${NETWORK}`);
const setup = { deployment, circuitLock, pool, networkPassphrase: PASSPHRASE };

await build({
  entryPoints: [path.join(HERE, "page.mjs")], bundle: true, format: "esm", outfile: path.join(HERE, "app.js"),
  // Bundle Stellar Wallets Kit when the harness has it installed (JSR), so listWallets() runs for real.
  external: ["stellar-private-payments", ...(existsSync(path.join(HERE, "node_modules/@creit-tech/stellar-wallets-kit")) ? [] : ["@creit-tech/*"])],
  nodePaths: [path.join(HERE, "node_modules")], // dist/ lives outside this folder
  define: { global: "globalThis" }, // some wallet libraries expect Node's "global"; apps define it the same way
  logLevel: "warning",
});

async function fund() {
  const kp = StellarSdk.Keypair.random();
  const r = await fetch(`${NET.friendbot}?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`friendbot ${r.status}`);
  return kp;
}

/**
 * Peak resident memory (KiB) of a browser: the process launched with this
 * profile directory and every descendant (renderers, GPU, workers' hosts).
 */
function memorySampler(marker) {
  let peak = 0;
  const sample = () => {
    try {
      const rows = execFileSync("ps", ["-eo", "pid=,ppid=,rss=,args="], { encoding: "utf8", maxBuffer: 1 << 24 })
        .split("\n").map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
        .map(([, pid, ppid, rss, args]) => ({ pid: +pid, ppid: +ppid, rss: +rss, args }));
      const roots = rows.filter((r) => r.args.includes(`--user-data-dir=${marker}`) && !r.args.includes("--type="));
      const inTree = new Set(roots.map((r) => r.pid));
      let grew = true;
      while (grew) { grew = false; for (const r of rows) if (!inTree.has(r.pid) && inTree.has(r.ppid)) { inTree.add(r.pid); grew = true; } }
      const total = rows.filter((r) => inTree.has(r.pid)).reduce((s2, r) => s2 + r.rss, 0);
      peak = Math.max(peak, total);
    } catch { /* ps raced a process exit */ }
  };
  const timer = setInterval(sample, 200);
  return { reset() { peak = 0; sample(); }, peakMiB: () => Math.round(peak / 1024), stop: () => clearInterval(timer) };
}

// Mobile proxy: the whole browser gets a cgroup CPU quota (default 25% of one
// core: measured 4.3x slower than one free core here), so proving, workers
// and the page all run as on a slow phone. Falls back to two pinned cores.
const MOBILE_CPU_QUOTA = process.env.HARNESS_MOBILE_CPU_QUOTA ?? "25%";
// DevTools CPU throttling (HARNESS_MOBILE_THROTTLE=4 or 6) instead of the cgroup quota; pages only, see above.
const CDP_THROTTLE = Number(process.env.HARNESS_MOBILE_THROTTLE ?? 0) || null;
const hasSystemdRun = (() => { try { execFileSync("systemd-run", ["--user", "--scope", "--quiet", "true"]); return true; } catch { return false; } })();

/**
 * DevTools CPU throttling on every page and worker of the browser, including
 * the prover and storage workers (Playwright opens CDP sessions on pages
 * only, and page throttling does not reach workers). Raw CDP over the
 * browser endpoint: auto-attach (flattened, paused at start) to each target,
 * throttle it, recurse into its children, then let it run.
 */
async function throttleEverything(cdpPort, rate) {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const msgId = ++id;
    pending.set(msgId, resolve);
    ws.send(JSON.stringify({ id: msgId, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const attach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
  throttled.length = 0;
  ws.onmessage = async ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method !== "Target.attachedToTarget") return;
    const { sessionId, targetInfo } = msg.params;
    if (["page", "worker", "iframe", "shared_worker"].includes(targetInfo.type)) {
      const r = await send("Emulation.setCPUThrottlingRate", { rate }, sessionId);
      throttled.push({ type: targetInfo.type, url: targetInfo.url.slice(-60), ok: !r.error, error: r.error?.message });
      await send("Target.setAutoAttach", attach, sessionId);
    }
    await send("Runtime.runIfWaitingForDebugger", {}, sessionId);
  };
  await send("Target.setAutoAttach", attach);
  return { close: () => ws.close() };
}
const throttled = [];

async function openBrowser(profile, dir, port) {
  const launch = { headless: true, args: ["--enable-features=DocumentIsolationPolicy"] };
  const cdpPort = profile === "mobile" && CDP_THROTTLE ? port + 1000 : null;
  if (cdpPort) launch.args.push(`--remote-debugging-port=${cdpPort}`);
  if (profile === "mobile" && !CDP_THROTTLE) {
    const wrapper = path.join(dir, "..", `chrome-mobile-${path.basename(dir)}.sh`);
    const exe = chromium.executablePath();
    await writeFile(wrapper, hasSystemdRun
      ? `#!/bin/sh\nexec systemd-run --user --scope --quiet -p CPUQuota=${MOBILE_CPU_QUOTA} "${exe}" "$@"\n`
      : `#!/bin/sh\nexec taskset -c 0,1 "${exe}" "$@"\n`, { mode: 0o755 });
    launch.executablePath = wrapper;
  }
  const ctx = await chromium.launchPersistentContext(dir, {
    ...launch,
    ...(profile === "mobile" ? { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.6 } : {}),
  });
  if (cdpPort) ctx.on("close", (await throttleEverything(cdpPort, CDP_THROTTLE)).close);
  const page = ctx.pages()[0] ?? await ctx.newPage();
  page.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error" || (process.env.HARNESS_VERBOSE && !/background sync/.test(t))) console.error(`  [page:${m.type()}] ${t.slice(0, 300)}`);
  });
  page.on("requestfailed", (r) => console.error(`  [net] ${r.failure()?.errorText} ${r.url().slice(0, 200)}`));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => document.title === "ready", null, { timeout: 120_000 });
  return { ctx, page };
}

const OP_TIMEOUT_MS = Number(process.env.HARNESS_OP_TIMEOUT_MS ?? 360_000);
const within = (p, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} did not finish in ${OP_TIMEOUT_MS} ms`)), OP_TIMEOUT_MS))]);

const results = { network: NETWORK, pool, startedAt: new Date().toISOString(), cpu: execFileSync("sh", ["-c", "grep -m1 'model name' /proc/cpuinfo | cut -d: -f2; nproc"], { encoding: "utf8" }).trim().replace(/\n/, " / cores: "), runs: [], probes: {}, vectors: {}, deviceKey: null };
const walletOrigin = await startWalletOrigin(18999);
let port = 18100;

for (const mode of modes) {
  const server = await startServer({ mode, port: ++port, rpcUrl: NET.rpcUrl, horizonUrl: NET.horizonUrl });
  for (const profile of profiles) {
    const run = { mode, profile, ok: false, steps: {} };
    results.runs.push(run);
    if (profile === "mobile") run.cpuLimit = CDP_THROTTLE ? `DevTools CPU throttling ${CDP_THROTTLE}x` : hasSystemdRun ? `cgroup CPUQuota=${MOBILE_CPU_QUOTA}` : "taskset 2 cores";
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
      if (!results.wallets && existsSync(path.join(HERE, "node_modules/@creit-tech/stellar-wallets-kit"))) {
        results.wallets = await page.evaluate(() => window.client.listWallets().then((w) => w.map(({ id, name, kind, installed }) => ({ id, name, kind, installed })), (e) => ({ error: String(e?.message ?? e) })));
        console.log(`listWallets: ${JSON.stringify(results.wallets).slice(0, 400)}`);
      }
      if (mode === modes[0] && profile === profiles[0]) results.probes[mode] = await page.evaluate((o) => window.harness.walletProbe(o), "http://127.0.0.1:18999");
      await ctx.close();

      ({ ctx, page } = await openBrowser(profile, aliceDir, port));
      const aliceConnect = await page.evaluate((a) => window.harness.connect(a), { secret: alice.secret(), setup });
      run.steps.connect = { ms: Math.round(aliceConnect.connectMs), keySource: aliceConnect.caps.keySource };
      results.probes[mode] ??= await page.evaluate((o) => window.harness.walletProbe(o), "http://127.0.0.1:18999");
      if (NETWORK === "local" && !run.steps.register && mode === "plain" && profile === "desktop") {
        memAlice.reset();
        const r = await page.evaluate(() => window.harness.op("register"));
        run.steps.register = { ms: Math.round(r.totalMs), provingMs: r.provingMs && Math.round(r.provingMs), txHash: r.receipt.txHash, peakMiB: memAlice.peakMiB() };
      }
      for (const [name, argv] of [["shield", ["XLM", "5"]], ["sendPrivately", [bobAddress.value, "XLM", "2"]]]) {
        memAlice.reset();
        const r = await within(page.evaluate(([n, a]) => window.harness.op(n, ...a), [name, argv]), name);
        run.steps[name] = { ms: Math.round(r.totalMs), provingMs: r.provingMs && Math.round(r.provingMs), txHash: r.receipt.txHash, ledger: r.receipt.ledger, peakMiB: memAlice.peakMiB(), stages: r.stages.map((s) => s.stage).filter((s, i, a) => s !== a[i - 1]) };
        console.log(`  ${name}: ${run.steps[name].ms} ms (proving ${run.steps[name].provingMs} ms), ${run.steps[name].peakMiB} MiB, tx ${run.steps[name].txHash}`);
      }
      if (CDP_THROTTLE) run.throttledTargets = throttled.map(({ type, ok, error }) => ({ type, ok, ...(error ? { error } : {}) }));
      run.steps.aliceBalances = await page.evaluate(() => window.harness.call("balances"));
      await ctx.close();

      ({ ctx, page } = await openBrowser(profile, bobDir, port));
      await page.evaluate((a) => window.harness.connect(a), { secret: bob.secret(), setup });
      const synced = await within(page.evaluate(() => window.harness.call("sync")), "sync");
      const balances = await page.evaluate(() => window.harness.call("balances"));
      run.steps.receive = { newReceipts: synced.newReceipts, private: balances.private };
      if (!balances.private.some((b) => b.asset === "XLM" && b.amount === "2")) throw new Error(`bob's private balance is ${JSON.stringify(balances.private)}, expected 2 XLM`);
      memBob.reset();
      const w = await within(page.evaluate((to) => window.harness.op("withdraw", to, "XLM", "1"), bob.publicKey()), "withdraw");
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

// Device-key path (wallet without SEP-53), backup and restore, once (local only).
if (NETWORK === "local" && !VECTORS_ONLY) {
  const server = await startServer({ mode: "plain", port: ++port });
  const base = await mkdtemp(path.join(tmpdir(), "sb-harness-"));
  try {
    const wallet = await fund();
    const { ctx, page } = await openBrowser("desktop", path.join(base, "dev"), port);
    const c = await page.evaluate((a) => window.harness.connect(a), { secret: wallet.secret(), deviceKey: true, setup });
    const addr = await page.evaluate(() => window.harness.call("getShieldedAddress"));
    const s = await page.evaluate(() => window.harness.op("shield", "XLM", "1"));
    const backup = await page.evaluate(() => window.harness.backupText("a long test passphrase"));
    results.deviceKey = { keySource: c.caps.keySource, owner: addr.owner, wallet: wallet.publicKey(), ownerDiffers: addr.owner !== wallet.publicKey(), shieldTx: s.receipt.txHash, backupBytes: backup.length };
    await ctx.close();

    // Restore on a fresh profile ("new device"): same owner, same shielded address.
    const fresh = await openBrowser("desktop", path.join(base, "dev2"), port);
    await fresh.page.evaluate((st) => window.harness.create(st), setup);
    const wrong = await fresh.page.evaluate((t) => window.harness.restore(t, "the wrong passphrase").then(() => "ok", (e) => e.code), backup);
    await fresh.page.evaluate((t) => window.harness.restore(t, "a long test passphrase"), backup);
    await fresh.page.evaluate((a) => window.harness.connect(a), { secret: wallet.secret(), deviceKey: true, setup });
    const restored = await fresh.page.evaluate(() => window.harness.call("getShieldedAddress"));
    await fresh.page.evaluate(() => window.harness.call("sync"));
    const restoredBalance = await fresh.page.evaluate(() => window.harness.call("balances"));
    await fresh.page.evaluate(() => window.harness.call("forgetKeys"));
    const afterForget = await fresh.page.evaluate(async () => ({ caps: window.client.capabilities(), lastBackupAt: await window.client.lastBackupAt() }));
    Object.assign(results.deviceKey, { wrongPassphrase: wrong, restoredSameOwner: restored.owner === addr.owner,
      restoredSameAddress: restored.value === addr.value, restoredPrivate: restoredBalance.private, afterForget });
    console.log(`device-key: ${JSON.stringify(results.deviceKey)}`);
    await fresh.ctx.close();

  } catch (e) {
    results.deviceKeyError = String(e?.message ?? e).slice(0, 2000);
    console.error(`device-key FAILED: ${results.deviceKeyError}`);
  } finally {
    await rm(base, { recursive: true, force: true });
    server.close();
  }
}
// Same account, same shielded keys: browser WASM (SDK SEP-53 path) vs the
// native CLI's `spp keys` for fixed TEST-ONLY seeds. Testnet uses the
// committed fixture; local needs HARNESS_CLI_KEYS (`spp keys --json`, seed 1).
// Key derivation is local: nothing is funded or submitted.
{
  const fixture = NETWORK === "testnet"
    ? JSON.parse(await readFile(path.join(HERE, "../fixtures/spp-key-vectors.testnet.json"), "utf8")).vectors
    : process.env.HARNESS_CLI_KEYS ? [(({ note_public_key: n, encryption_public_key: e }) => ({ seedByte: 1, notePublicKey: n.replace(/^0x/, "").toLowerCase(), encryptionPublicKey: e.replace(/^0x/, "").toLowerCase() }))(JSON.parse(await readFile(process.env.HARNESS_CLI_KEYS, "utf8")))] : [];
  const server = await startServer({ mode: "plain", port: ++port, rpcUrl: NET.rpcUrl, horizonUrl: NET.horizonUrl });
  const base = await mkdtemp(path.join(tmpdir(), "sb-harness-"));
  results.vectors = { checked: [], matchesCli: fixture.length ? true : undefined };
  try {
    for (const want of fixture) {
      const kp = StellarSdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, want.seedByte));
      const v = await openBrowser("desktop", path.join(base, `vec${want.seedByte}`), port);
      try {
        await v.page.evaluate((a) => window.harness.connect(a), { secret: kp.secret(), setup });
        const [, note, enc] = (await v.page.evaluate(() => window.harness.call("getShieldedAddress"))).value.split(":");
        const same = note === want.notePublicKey && enc === want.encryptionPublicKey;
        results.vectors.checked.push({ account: kp.publicKey(), same });
        results.vectors.matchesCli &&= same;
        console.log(`shielded keys, browser vs CLI for ${kp.publicKey()}: ${same ? "identical" : "DIFFERENT"}`);
      } finally { await v.ctx.close(); }
    }
  } catch (e) {
    results.vectors.matchesCli = false;
    results.vectors.error = String(e?.message ?? e).slice(0, 2000);
    console.error(`vector FAILED: ${results.vectors.error}`);
  } finally {
    await rm(base, { recursive: true, force: true });
    server.close();
  }
}

walletOrigin.close();
await writeFile(outFile, JSON.stringify(results, null, 2));
console.log(`results: ${outFile}`);
process.exit(results.runs.every((r) => r.ok) && (NETWORK !== "local" || VECTORS_ONLY || results.deviceKey) && results.vectors.matchesCli !== false
  && (!results.wallets || !results.wallets.error) ? 0 : 1);
