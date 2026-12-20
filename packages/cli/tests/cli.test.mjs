// Every command with a fake network: output, exit codes, and no secret anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrivateError } from "@stealthbridge/sdk/private";
import { FileKeyStore } from "@stealthbridge/sdk/private/node";
import { EXIT, main } from "../dist/index.js";

const PASS = "cli-test passphrase: Heron-5512";
const SECRET = "SBGWSG6BTNCKCOB3DIFBGCVMUPQFYPA2G4O34RMTB343OYPXU5DJDVMN"; // public SEP-5 test vector
const ADDRESS = "GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6";
const lock = JSON.parse(readFileSync(new URL("../../../tests/fixtures/privacy-dependency-lock.v2.json", import.meta.url), "utf8"));

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "sb-cli-"));
  const s = { dir, out: [], err: [], calls: [], fail: null, stages: ["preparing", "submitting", "confirmed"], answers: [], closed: 0, lock, history: { ready: true, archivedTip: 50, lagLedgers: 3 } };
  const op = (kind) => async (...a) => {
    const { onProgress } = a.pop();
    s.calls.push([kind, ...a]);
    for (const stage of s.stages) onProgress({ stage });
    if (s.fail) throw s.fail;
    return { kind, asset: a.at(-2), amount: a.at(-1), txHash: "ab".repeat(32), ledger: 5, confirmedAt: "2026-12-20T00:00:00Z" };
  };
  const client = {
    async connectSigner(_id, signer) { s.calls.push(["connect", signer.address]); }, async sync() {},
    async balances() { return { private: [{ asset: "XLM", amount: "3" }], public: [{ asset: "XLM", amount: "9" }], syncedThroughLedger: 5 }; },
    async getShieldedAddress() { return { value: "sbz1:abc", owner: ADDRESS, registered: false }; },
    register: op("register"), shield: op("shield"), sendPrivately: op("private-send"), withdraw: op("withdraw"),
  };
  s.io = {
    out: (l) => s.out.push(l), err: (l) => s.err.push(l), env: { STEALTHBRIDGE_PASSPHRASE: PASS }, directory: dir,
    secret: async () => s.answers.shift() ?? assert.fail("asked for a secret"),
    open: async (o) => ({ client, keys: await FileKeyStore.open(join(o.directory, "keys.json"), o.passphrase), close: async () => { s.closed++; } }),
    poolCode: async () => [{ pool: "C1", state: "ok" }],
    fetch: async (url) => new Response(JSON.stringify(String(url).endsWith("/health") ? s.history : s.lock)),
  };
  s.run = async (...argv) => { s.out.length = 0; s.err.length = 0; const code = await main(argv, s.io); for (const l of [...s.out, ...s.err]) assert.ok(!l.includes(PASS) && !l.includes(SECRET), "a secret was printed"); return code; };
  return s;
}

test("keys: import, backup, restore, never over existing keys", async () => {
  const s = setup();
  try {
    assert.equal(await s.run("balance"), EXIT.failed);
    s.answers = [SECRET];
    assert.equal(await s.run("keys", "create", "--import", "--json"), EXIT.ok);
    assert.equal(JSON.parse(s.out[0]).address, ADDRESS);
    assert.equal(await s.run("keys", "create"), EXIT.failed);
    const backup = join(s.dir, "backup.json");
    assert.equal(await s.run("keys", "backup", backup), EXIT.ok);
    assert.equal(statSync(backup).mode & 0o777, 0o600);
    assert.equal(await s.run("keys", "restore", backup), EXIT.usage);
    rmSync(join(s.dir, "keys.json"));
    s.io.env.STEALTHBRIDGE_PASSPHRASE = `${PASS}!`;
    assert.equal(await s.run("keys", "restore", backup), EXIT.failed);
    assert.ok(!existsSync(join(s.dir, "keys.json")));
    s.io.env.STEALTHBRIDGE_PASSPHRASE = PASS;
    assert.equal(await s.run("keys", "restore", backup), EXIT.ok);
    assert.equal(await s.run("keys", "address"), EXIT.ok);
    assert.match(s.out[0], /sbz1:abc/);
  } finally { rmSync(s.dir, { recursive: true }); }
});

test("money commands: JSON on stdout, progress on stderr, and honest exit codes", async () => {
  const s = setup();
  try {
    await s.run("keys", "create");
    assert.equal(await s.run("balance", "--json"), EXIT.ok);
    assert.equal(JSON.parse(s.out[0]).private[0].amount, "3");
    for (const argv of [["shield", "2"], ["send", "sbz1:x", "2"], ["withdraw", ADDRESS, "2"]]) {
      assert.equal(await s.run(...argv, "--asset", "EURC", "--json"), EXIT.ok);
      assert.equal(s.out.length, 1); assert.equal(JSON.parse(s.out[0]).txHash, "ab".repeat(32)); assert.ok(s.err.length > 1);
    }
    assert.deepEqual(s.calls.filter(([k]) => k !== "connect"), [["shield", "EURC", "2"], ["private-send", "sbz1:x", "EURC", "2"], ["withdraw", ADDRESS, "EURC", "2"]]);
    s.fail = new PrivateError("NETWORK", "No answer.");
    assert.equal(await s.run("send", "sbz1:x", "2", "--json"), EXIT.maybeSent);
    assert.equal(JSON.parse(s.out[0]).mayHaveBeenSent, true);
    s.stages = ["preparing"]; s.fail = new PrivateError("INSUFFICIENT_BALANCE", "Not enough.");
    assert.equal(await s.run("send", "sbz1:x", "2"), EXIT.failed);
    assert.equal(s.closed, 6, "the client is always closed");
    for (const bad of [["send", "x"], ["nonsense"], ["shield", "1", "--asset", "BTC"], ["balance", "--network", "mainnet"], ["balance", "--passphrase", "x"]]) assert.equal(await s.run(...bad), EXIT.usage);
  } finally { rmSync(s.dir, { recursive: true }); }
});

test("history check and lock check fail loudly", async () => {
  const s = setup();
  try {
    assert.equal(await s.run("history", "check"), EXIT.ok);
    s.history = { ready: false };
    assert.equal(await s.run("history", "check"), EXIT.failed);
    assert.equal(await s.run("lock", "check"), EXIT.ok);
    s.lock = structuredClone(lock);
    s.lock.rails["personal-shielded-pool"].testnetDeployment.contracts.find((c) => c.role === "pool").wasmSha256 = "00";
    assert.equal(await s.run("lock", "check", "--json"), EXIT.failed);
    assert.equal(JSON.parse(s.out[0]).problems.length, 1);
  } finally { rmSync(s.dir, { recursive: true }); }
});

test("history check never treats malformed or missing progress as ready", async () => {
  const s = setup();
  try {
    for (const row of [{}, { archivedTip: 0 }, { archivedTip: "50" }, { archivedTip: 2 ** 32 },
      { lagLedgers: -1 }, { lagLedgers: 0.2 }, { lagLedgers: null }, { ready: "true" }]) {
      s.history = Object.keys(row).length ? { ready: true, archivedTip: 50, lagLedgers: 0, ...row } : { ready: true };
      assert.equal(await s.run("history", "check", "--json"), EXIT.failed);
      assert.equal(JSON.parse(s.out[0]).ok, false);
    }
    s.history = { ready: true, archivedTip: 50, lagLedgers: 0 };
    assert.equal(await s.run("history", "check"), EXIT.ok);
    assert.match(s.out[0], /0 behind/);
    s.io.fetch = async () => new Response(JSON.stringify(s.history), { status: 503 });
    assert.equal(await s.run("history", "check"), EXIT.failed);
    s.io.fetch = async () => new Response("{");
    assert.equal(await s.run("history", "check"), EXIT.failed);
    let options;
    s.io.fetch = async (_, init) => { options = init; throw new Error("private network details"); };
    assert.equal(await s.run("history", "check", "--json"), EXIT.failed);
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.cache, "no-store");
    assert.deepEqual(JSON.parse(s.out[0]), { ok: false, archivedTip: null, lagLedgers: null });
  } finally { rmSync(s.dir, { recursive: true }); }
});
