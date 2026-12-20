/** The real terminal, key folder and network behind the commands. */
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { createPrivateClient, MemoryKeyStore, TESTNET_POOLS } from "@stealthbridge/sdk/private";
import { createNodePrivateClient } from "@stealthbridge/sdk/private/node";
import type { Io } from "./index.js";

/** Asks without showing what is typed. Never from a command-line flag: those end up in shell history and process lists. */
async function secret(question: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error("There is no terminal to type a secret in. Set STEALTHBRIDGE_PASSPHRASE instead.");
  process.stderr.write(question);
  const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  try { return await new Promise<string>((done, fail) => { rl.question("", done); rl.on("SIGINT", () => fail(new Error("Cancelled."))); }); } finally { rl.close(); process.stderr.write("\n"); }
}

const upstream = () => resolve(createRequire(import.meta.url).resolve("stellar-private-payments"), "../..");

export function terminal(): Io {
  return {
    out: (line) => { process.stdout.write(`${line}\n`); },
    err: (line) => { process.stderr.write(`${line}\n`); },
    env: process.env,
    directory: join(homedir(), ".stealthbridge"),
    secret,
    open: (o) => createNodePrivateClient({ ...o, upstreamDirectory: upstream() }),
    poolCode: (rpcUrl) => createPrivateClient({
      network: "testnet", networkPassphrase: "Test SDF Network ; September 2015", rpcUrl, keyStore: new MemoryKeyStore(), pools: TESTNET_POOLS,
      deployment: { network: "testnet", kdf_domain: "", pools: Object.values(TESTNET_POOLS).map((poolContractId) => ({ poolContractId, tokenContractId: "", enabled: true, asset: { kind: "native" } })) },
      upstreamBaseUrl: "file:///unused/",
    }).poolCodeStatus(),
    fetch,
  };
}
