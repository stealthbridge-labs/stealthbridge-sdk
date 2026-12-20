// The whole private flow through the SDK's Node client against a real network:
// register, shield, send privately, receive, withdraw. New throwaway accounts
// each run, funded by that network's Friendbot.
//
//   node tests/network/node-flow.mjs local    --deployment FILE --client DIR
//   node tests/network/node-flow.mjs testnet  --client DIR --bootnode URL
//
// --client is an unpacked stellar-private-payments 0.5.0. `local` needs the
// pinned contracts on a quickstart at 127.0.0.1:8000 (tests/network/run-local.sh
// does both). Prints one JSON line per step with its transaction hash, never a key.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createAccount, createNodePrivateClient, openAccount } from "../../dist/private/node/index.js";

const { positionals: [mode], values: o } = parseArgs({ allowPositionals: true, options: { deployment: { type: "string" }, client: { type: "string" }, bootnode: { type: "string" } } });
assert(mode === "local" || mode === "testnet", "usage: node-flow.mjs local|testnet …");
const local = mode === "local";
const networkPassphrase = local ? "Standalone Network ; February 2017" : "Test SDF Network ; September 2015";
const friendbot = local ? "http://127.0.0.1:8000/friendbot" : "https://friendbot.stellar.org/";
const deployment = local ? JSON.parse(readFileSync(o.deployment, "utf8")) : undefined;
const network = local
  ? { networkPassphrase, rpcUrl: "http://127.0.0.1:8000/rpc", deployment: { ...deployment, network: "testnet" }, pools: { XLM: deployment.pools[0].poolContractId }, poolCode: false }
  : { networkPassphrase, ...(o.bootnode ? { bootnodeUrl: o.bootnode } : {}) };

const work = mkdtempSync(join(tmpdir(), "stealthbridge-node-"));
const started = Date.now();
const say = (step, more = {}) => console.log(JSON.stringify({ step, seconds: Math.round((Date.now() - started) / 100) / 10, ...more }));

/** Opens one person's client, runs `use`, closes it again. */
async function as(name, use) {
  const directory = join(work, name);
  const n = await createNodePrivateClient({ directory, passphrase: `throwaway-${name}-passphrase`, create: true, ...(o.client ? { upstreamDirectory: o.client } : {}), ...network });
  try {
    const signer = await openAccount(n.keys, { networkPassphrase }).catch(async () => {
      const made = await createAccount(n.keys, undefined, { networkPassphrase });
      assert((await fetch(`${friendbot}?addr=${made.address}`)).ok, "Friendbot didn't fund the account");
      return made;
    });
    await n.client.connectSigner("local-key", signer);
    say(`${name}: connected`);
    return await use(n.client, signer.address);
  } finally { await n.close(); }
}
const shielded = async (client) => Number((await client.balances()).private.find((b) => b.asset === "XLM")?.amount ?? 0);

try {
  const recipient = await as("recipient", async (c, address) => { say("recipient registers", { tx: (await c.register()).txHash }); return address; });
  await as("sender", async (c, address) => {
    say("sender registers", { tx: (await c.register()).txHash });
    say("shield 5 XLM", { tx: (await c.shield("XLM", "5")).txHash });
    say("send 2 XLM privately", { tx: (await c.sendPrivately(recipient, "XLM", "2")).txHash });
    say("withdraw 1 XLM", { tx: (await c.withdraw(address, "XLM", "1")).txHash });
    const left = await shielded(c);
    // The pool may keep a fee on each of the two spends: 0.1 XLM on Testnet, nothing on the local deployment.
    assert([2, 1.8].includes(left), `the sender should have 2 XLM left, or 1.8 after the Testnet pool's fees; has ${left}`);
  });
  // The same folder opened again: the encrypted key file and database must still fit together.
  await as("recipient", async (c) => {
    await c.sync();
    assert.equal(await shielded(c), 2, "the recipient should have 2 XLM");
    say("recipient has 2 XLM");
  });
  say("done");
} finally { rmSync(work, { recursive: true, force: true }); }
