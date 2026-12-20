/**
 * `@stealthbridge/sdk/private/node`: the private client in Node.js 22 or
 * later, for servers, scripts and the CLI. Same client, same proofs and same
 * checks as in the browser: every file of the pinned upstream client is
 * compared with the SDK's hashes before it runs. Testnet only.
 *
 * Whoever runs this process holds the keys. A server that uses it can spend
 * the money in it and see its payments; don't run it for your users.
 */
import { mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPrivateClient, type PrivateClientConfig } from "../client.js";
import { PrivateError } from "../errors.js";
import { PUBLISHED_TESTNET_DEPLOYMENT } from "./deployment.js";
import { TESTNET_POOLS, withStealthBridgePools } from "../deployment.js";
import { FileKeyStore } from "./key-file.js";
import { NodeWorker, errorsOnly, moduleUrl, stopWorkers } from "./web-worker.js";

export { FileKeyStore } from "./key-file.js";
export { createAccount, openAccount, type AccountOptions } from "./account.js";

type Passed = Omit<PrivateClientConfig, "network" | "networkPassphrase" | "keyStore" | "upstreamBaseUrl" | "loadUpstream" | "verifiedLoader" | "host" | "wallets" | "proverWorkerUrl" | "storageWorkerUrl" | "deployment" | "pools" | "rpcUrl">;
/** Options of `createNodePrivateClient`; anything else is a `PrivateClientConfig` setting. */
export interface NodeClientOptions extends Partial<Passed> {
  /** Folder for the encrypted key file and note database (created with mode 0700). One process at a time. */
  directory: string;
  /** Opens the key file. Read it from a prompt or a secret store, never from the command line. */
  passphrase: string;
  /** Make the key file if there is none. */
  create?: boolean;
  rpcUrl?: string;
  /** Default: the published Testnet pools. */
  deployment?: PrivateClientConfig["deployment"];
  pools?: PrivateClientConfig["pools"];
  networkPassphrase?: string;
  /** The folder of `stellar-private-payments` 0.5.0. Default: the installed package. */
  upstreamDirectory?: string;
}
/** An open private client and its key file. */
export interface NodePrivateClient {
  client: ReturnType<typeof createPrivateClient>;
  keys: FileKeyStore;
  /** Ends the workers and frees the folder. Call it, or the process keeps running. */
  close(): Promise<void>;
}

const HOST = Symbol.for("stealthbridge.node-host");
/** Gives upstream's main module its browser names as module-local ones. In a worker they are the thread's own. */
const PRELUDE = `const __host = global[Symbol.for("stealthbridge.node-host")] ?? global; const { globalThis, window, self, Window, Worker, FinalizationRegistry, console } = __host === global ? { globalThis: global, window: undefined, self: global, Window: global.Window, Worker: global.Worker, FinalizationRegistry: global.FinalizationRegistry, console: global.console } : __host;\n`;

/**
 * Upstream frees some objects when a client closes and again when they are
 * garbage collected. The second free throws, harmlessly: a browser logs it,
 * but Node would end the program.
 */
class QuietFinalizationRegistry<T> extends FinalizationRegistry<T> {
  constructor(cleanup: (held: T) => void) { super((held) => { try { cleanup(held); } catch { /* already freed */ } }); }
}

function host(database: string): EventTarget {
  const g = global as unknown as Record<PropertyKey, unknown>;
  const held = g[HOST] as { globalThis: EventTarget & { directory: string } } | undefined;
  if (held) { held.globalThis.directory = database; return held.globalThis; }
  const page = Object.assign(new EventTarget(), {
    directory: database, crossOriginIsolated: true, SharedArrayBuffer,
    navigator: { hardwareConcurrency: availableParallelism() },
    fetch: (...a: Parameters<typeof fetch>) => fetch(...a),
    // Upstream's own retry timers must not keep the program running; its workers do that until close().
    setTimeout: (f: () => void, ms?: number) => setTimeout(f, ms).unref(), clearTimeout: (t: never) => clearTimeout(t),
    setInterval: (f: () => void, ms?: number) => setInterval(f, ms).unref(), clearInterval: (t: never) => clearInterval(t),
    queueMicrotask, crypto, performance, URL, Blob, Request, Response, Headers, AbortController,
  });
  Object.defineProperty(global, HOST, { value: {
    globalThis: page, window: page, self: page,
    Window: class { static [Symbol.hasInstance](v: unknown) { return v === page; } },
    FinalizationRegistry: QuietFinalizationRegistry, console: errorsOnly(console),
    Worker: class extends NodeWorker { constructor(u: string | URL) { super(u, page.directory); } },
  } });
  return page;
}

async function readPackageFile(input: RequestInfo | URL): Promise<Response> {
  const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try { return new Response(new Uint8Array(readFileSync(fileURLToPath(href)))); } catch { return new Response(null, { status: 404 }); }
}

/** Two processes on one note database would damage it. */
function lock(directory: string): () => void {
  const path = join(directory, "in-use");
  for (let again = false; ; again = true) {
    try { writeFileSync(path, String(process.pid), { flag: "wx", mode: 0o600 }); return () => { try { unlinkSync(path); } catch { /* already gone */ } }; } catch (cause) {
      if ((cause as { code?: string }).code !== "EEXIST") throw new PrivateError("INVALID_INPUT", "This folder can't be used.", { cause });
      let pid = 0;
      try { pid = Number(readFileSync(path, "utf8")); } catch { /* it was just removed */ }
      let alive = false;
      if (pid > 0) try { process.kill(pid, 0); alive = true; } catch (e) { alive = (e as { code?: string }).code === "EPERM"; }
      if (alive || again) throw new PrivateError("INVALID_INPUT", `This folder is in use by another process${pid ? ` (${pid})` : ""}.`, { cause });
      try { unlinkSync(path); } catch { /* someone else did */ }
    }
  }
}

let active = false;

/** Opens the private client. One at a time per process. */
export async function createNodePrivateClient(o: NodeClientOptions): Promise<NodePrivateClient> {
  if (active) throw new PrivateError("INVALID_INPUT", "This process already has a private client open. Close it first.");
  active = true;
  let unlock = () => {};
  try {
    const { directory, passphrase, create, rpcUrl, deployment, pools, networkPassphrase, upstreamDirectory, ...rest } = o;
    const dir = resolve(directory), database = join(dir, "notes");
    mkdirSync(database, { recursive: true, mode: 0o700 });
    unlock = lock(dir);
    const keys = await FileKeyStore.open(join(dir, "keys.json"), passphrase, { create: create === true });
    let files: string;
    try { files = upstreamDirectory ? resolve(upstreamDirectory) : resolve(createRequire(import.meta.url).resolve("stellar-private-payments"), "../.."); } catch (cause) {
      throw new PrivateError("INVALID_INPUT", "Install stellar-private-payments 0.5.0 next to @stealthbridge/sdk, or set upstreamDirectory.", { cause });
    }
    const events = host(database);
    const client = createPrivateClient({
      ...rest,
      network: "testnet", networkPassphrase: networkPassphrase ?? "Test SDF Network ; September 2015",
      rpcUrl: rpcUrl ?? "https://soroban-testnet.stellar.org",
      deployment: deployment ?? withStealthBridgePools(PUBLISHED_TESTNET_DEPLOYMENT), pools: pools ?? TESTNET_POOLS,
      keyStore: keys, upstreamBaseUrl: `${pathToFileURL(files).href}/`,
      verifiedLoader: {
        fetch: readPackageFile, cacheName: null, threads: true,
        objectUrl: (bytes, type) => type === "text/javascript"
          ? moduleUrl(PRELUDE + (typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes)))
          : moduleUrl(bytes, type),
      },
      host: { events, async clearStorage() { await stopWorkers(); rmSync(database, { recursive: true, force: true }); mkdirSync(database, { mode: 0o700 }); } },
    });
    let closed: Promise<void> | null = null;
    return { client, keys, close: () => (closed ??= (async () => {
      try { await client.disconnect(); } finally { await stopWorkers(); unlock(); active = false; }
    })()) };
  } catch (e) { unlock(); active = false; throw e; }
}
