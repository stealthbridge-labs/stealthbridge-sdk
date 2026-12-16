// USDC through StealthBridge's own Testnet pool: the deployment manifest is
// upstream's deployments.json (95f1e45, vendored unmodified) plus our pools.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createPrivateClient, MemoryKeyStore, TESTNET_POOLS, withStealthBridgePools } from "../dist/private/index.js";
import { PERSONAL_SHIELDED_POOL } from "../dist/index.js";

const upstream = JSON.parse(await readFile(new URL("./fixtures/spp-deployments.testnet.json", import.meta.url), "utf8"));
const USDC_POOL = "CAUNYGM7IKHPSSORJ2Z5WJMN27PWDTCXVLOWJIS4PVS7UXX3CF27O2QC";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

test("the Testnet pool per asset: upstream's plain XLM and EURC pools, our USDC pool", () => {
  assert.deepEqual({ ...TESTNET_POOLS }, {
    XLM: "CCVQ542UHTVJ7IMRH4A4X5IPPY5FTOHONQLFXBKRAOTSQBIIBW7RR3ZI",
    EURC: "CC3ON5MXB3BC6GIOUG55XKGZWOI6J7D62FROSO7ELUNPP6R2AQMJHLXZ",
    USDC: USDC_POOL,
  });
  const [usdc] = PERSONAL_SHIELDED_POOL.stealthbridgePools;
  // Upstream's pool code, attached to upstream's verifier and association sets.
  assert.equal(usdc.wasmSha256, PERSONAL_SHIELDED_POOL.pools.find((p) => p.asset === "XLM" && p.globalViewKey === "off").wasmSha256);
  assert.equal(usdc.attachedTo.verifier, upstream.verifiers.B);
  assert.equal(usdc.attachedTo.aspMembership, upstream.asp_membership);
  assert.equal(usdc.attachedTo.kdfDomain, upstream.kdf_domain);
});

test("the manifest gets our USDC pool appended in upstream's shape, once, without touching the input", () => {
  const before = JSON.stringify(upstream);
  const m = withStealthBridgePools(upstream);
  assert.equal(JSON.stringify(upstream), before);
  assert.equal(m.pools.length, upstream.pools.length + 1);
  assert.deepEqual(m.pools.at(-1), {
    poolContractId: USDC_POOL, tokenContractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA", deploymentLedger: 6092041,
    enabled: true, policyFlags: ["blocklist"], asset: { kind: "classic", code: "USDC", issuer: USDC_ISSUER },
  });
  assert.equal(withStealthBridgePools(m).pools.length, m.pools.length);
  for (const k of ["verifiers", "asp_membership", "public_key_registry", "kdf_domain"]) assert.deepEqual(m[k], upstream[k]);
});

test("a manifest our pools are not attached to is refused", () => {
  for (const bad of [
    { ...upstream, network: "local" },
    { ...upstream, kdf_domain: "tests" },
    { ...upstream, verifiers: { ...upstream.verifiers, B: "COTHER" } },
    { ...upstream, asp_membership: "COTHER" },
    { ...upstream, networkPassphrase: "Standalone Network ; February 2017" },
  ]) assert.throws(() => withStealthBridgePools(bad), (e) => e.code === "INVALID_INPUT");
});

// The client with USDC, against a fake upstream that records which pool it was asked for.
const EVENT = "stellar-private-payments:tx-progress";
let realFetch;
beforeEach(() => {
  globalThis.window = new EventTarget();
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/accounts/")) {
      return new Response(JSON.stringify({ balances: [
        { asset_type: "native", balance: "100.0000000" },
        { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER, balance: "12.5000000" },
      ] }));
    }
    const { method } = JSON.parse(init.body);
    const result = method === "getTransaction" ? { status: "SUCCESS", ledger: 7, createdAt: "1700000000" } : { sequence: 7 };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  };
});
afterEach(() => { delete globalThis.window; globalThis.fetch = realFetch; });

test("shield, balances and withdraw in USDC go to the USDC pool", async () => {
  const asked = [];
  let manifest;
  const pool = (id) => ({
    async deposit(units) { asked.push(["deposit", id, units]); return { status: "ok", hashes: ["b".repeat(64)] }; },
    async withdraw(units, to) { asked.push(["withdraw", id, units, to]); return { status: "ok", hashes: ["c".repeat(64)] }; },
    async balance() { return id === USDC_POOL ? 25_000_000n : 0n; },
    free() {},
  });
  const account = { async derivePrivacyKeys() { return {}; }, async pool({ poolContract }) { return pool(poolContract); }, free() {} };
  const m = {
    default: async () => undefined, TX_PROGRESS_EVENT: EVENT,
    Storage: { open: async () => ({ close: async () => {} }) },
    Client: { new: async (o) => { manifest = o.contractConfig; return {
      async prepareProvers() {}, proverInfo: () => ({ mode: "serial", threads: 1 }), async account() { return account; },
      async sync() {}, async backgroundSync() {}, stopBackgroundSync() {}, dispose() {},
    }; } },
  };
  const client = createPrivateClient({
    network: "testnet", rpcUrl: "http://rpc.test", horizonUrl: "http://horizon.test", networkPassphrase: "Test SDF Network ; September 2015",
    deployment: withStealthBridgePools(upstream), pools: TESTNET_POOLS, circuitsBaseUrl: "/c/", circuitLock: {},
    keyStore: new MemoryKeyStore(), poolCode: false, loadUpstream: async () => m,
  });
  const refuse = async () => { throw new Error("not used"); };
  const address = "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR";
  await client.connectSigner("albedo", { address, signTransaction: refuse, signAuthEntry: refuse });
  assert.ok(manifest.pools.some((p) => p.poolContractId === USDC_POOL), "upstream receives the manifest with our pool");

  const shielded = await client.shield("USDC", "2.5");
  assert.equal(shielded.asset, "USDC");
  const balances = await client.balances();
  assert.deepEqual(balances.private.find((b) => b.asset === "USDC"), { asset: "USDC", amount: "2.5" });
  assert.deepEqual(balances.public.find((b) => b.asset === "USDC"), { asset: "USDC", amount: "12.5" });
  await client.withdraw(address, "USDC", "1");
  assert.deepEqual(asked, [["deposit", USDC_POOL, 25_000_000n], ["withdraw", USDC_POOL, 10_000_000n, address]]);
});
