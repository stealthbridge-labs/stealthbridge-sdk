/** The `stealthbridge` commands. Testnet only. */
import { copyFile, constants, chmod, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { PERSONAL_SHIELDED_POOL, SDK_VERSION } from "@stealthbridge/sdk";
import { isPrivateError, UPSTREAM_PIN, type PrivateAsset, type PrivateClient, type ProgressEvent, type Receipt } from "@stealthbridge/sdk/private";
import { createAccount, FileKeyStore, openAccount, type NodeClientOptions, type NodePrivateClient } from "@stealthbridge/sdk/private/node";

/** What the commands need from outside; tests give their own. */
export interface Io {
  out(line: string): void;
  err(line: string): void;
  env: Record<string, string | undefined>;
  /** Default folder for keys and notes. */
  directory: string;
  secret(question: string): Promise<string>;
  open(o: NodeClientOptions): Promise<NodePrivateClient>;
  poolCode(rpcUrl: string): Promise<Array<{ pool: string; state: "ok" | "archived" }>>;
  fetch: typeof fetch;
}

/** Exit codes. Stable: scripts depend on them. */
export const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2, maybeSent: 3 });

const HISTORY = "https://stealthbridge-backend.vercel.app/v1/history";
const RPC = "https://soroban-testnet.stellar.org";
const LOCK = "https://raw.githubusercontent.com/stealthbridge-labs/stealthbridge-contracts/main/integrations/privacy-dependency-lock.v2.json";

export const HELP = `stealthbridge ${SDK_VERSION}: private payments on Stellar Testnet. No real money.

  stealthbridge keys create [--import] [--fund]   make a Stellar account here, or import one
  stealthbridge keys address [--register]         where others can pay you
  stealthbridge keys backup FILE                  copy the encrypted key file
  stealthbridge keys restore FILE                 put a backup in place (never over existing keys)
  stealthbridge balance                           private and public balance
  stealthbridge shield AMOUNT                     add money to the private balance (public)
  stealthbridge send TO AMOUNT                    pay privately: TO is sbz1:… or a registered G…
  stealthbridge withdraw TO AMOUNT                move money out to a G… account (public)
  stealthbridge history check                     is the pool history service up to date?
  stealthbridge lock check                        do the pools still run the reviewed code?

Options: --asset XLM|EURC|USDC (default XLM)  --json  --dir FOLDER  --rpc URL  --history URL
Passphrase: typed when asked, or STEALTHBRIDGE_PASSPHRASE. It is never a flag.
Exit codes: 0 done  1 failed, nothing was sent  2 wrong usage  3 may have been sent: check the balance first`;

function ledgerCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 0xffff_ffff ? value : null;
}

class Usage extends Error {}
const SENT = new Set<ProgressEvent["stage"]>(["submitting", "awaiting-confirmation", "confirmed"]);
const STAGE: Partial<Record<ProgressEvent["stage"], string>> = {
  preparing: "Preparing", "loading-circuits": "Loading", "awaiting-signature": "Signing", submitting: "Sending", "awaiting-confirmation": "Waiting for Stellar to confirm", confirmed: "Confirmed",
};

/** Runs one command and returns its exit code. Results go to `out`, everything else to `err`. */
export async function main(argv: string[], io: Io): Promise<number> {
  let json = argv.includes("--json");
  let sent = false;
  const say = (text: string, data: Record<string, unknown>) => io.out(json ? JSON.stringify(data) : text);
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, allowPositionals: true, options: {
        asset: { type: "string", default: "XLM" }, json: { type: "boolean", default: false }, dir: { type: "string" }, rpc: { type: "string", default: RPC }, history: { type: "string", default: HISTORY },
        network: { type: "string", default: "testnet" }, import: { type: "boolean" }, fund: { type: "boolean" }, register: { type: "boolean" }, help: { type: "boolean", short: "h" }, version: { type: "boolean" },
      } });
    } catch (e) { throw new Usage((e as Error).message.split("\n")[0]); }
    const { values: o, positionals } = parsed;
    json = o.json;
    const [command, ...rest] = positionals;
    if (o.version) { say(SDK_VERSION, { version: SDK_VERSION }); return EXIT.ok; }
    if (o.help || !command) { io.out(HELP); return o.help ? EXIT.ok : EXIT.usage; }
    if (o.network !== "testnet") throw new Usage("StealthBridge runs on Stellar Testnet only.");
    if (!["XLM", "EURC", "USDC"].includes(o.asset)) throw new Usage("--asset must be XLM, EURC or USDC.");
    const asset = o.asset as PrivateAsset;
    const directory = resolve(o.dir ?? io.env.STEALTHBRIDGE_DIR ?? io.directory);
    const keyFile = join(directory, "keys.json");
    const args = (...names: string[]) => {
      if (rest.length !== names.length) throw new Usage(`Use: stealthbridge ${command}${names.map((n) => ` ${n}`).join("")}`);
      return rest as string[];
    };
    const passphrase = async () => io.env.STEALTHBRIDGE_PASSPHRASE ?? io.secret("Passphrase: ");

    /** Opens the keys and connects the account in them. */
    const connected = async (use: (c: PrivateClient, address: string, onProgress: (p: ProgressEvent) => void) => Promise<void>) => {
      const n = await io.open({ directory, passphrase: await passphrase(), rpcUrl: o.rpc, bootnodeUrl: o.history, horizonUrl: "https://horizon-testnet.stellar.org" });
      let last = "";
      try {
        const signer = await openAccount(n.keys);
        io.err("Opening your private balance…");
        await n.client.connectSigner("local-key", signer);
        await use(n.client, signer.address, (p) => {
          sent ||= SENT.has(p.stage);
          const line = p.stage === "proving" ? `Making the proof on this computer, ${Math.round(p.elapsedMs / 1000)} s` : STAGE[p.stage] ?? p.stage;
          if (line !== last) io.err((last = line));
        });
      } finally { await n.close(); }
    };
    const done = (r: Receipt, text: string) => say(`${text}\nTransaction ${r.txHash}, ledger ${r.ledger}`, { ok: true, kind: r.kind, asset: r.asset, amount: r.amount, txHash: r.txHash, ledger: r.ledger, confirmedAt: r.confirmedAt });

    switch (command === "keys" || command === "history" || command === "lock" ? `${command} ${rest.shift() ?? ""}` : command) {
      case "keys create": {
        args();
        let word = io.env.STEALTHBRIDGE_PASSPHRASE;
        if (word === undefined) {
          word = await io.secret("Choose a passphrase (12 characters or more): ");
          if (await io.secret("Type it again: ") !== word) throw new Usage("The two passphrases differ. Nothing was created.");
        }
        const secretKey = o.import ? await io.secret("Stellar Testnet secret key (S…): ") : undefined;
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const signer = await createAccount(await FileKeyStore.open(keyFile, word, { create: true }), secretKey);
        if (o.fund) {
          const r = await io.fetch(`https://friendbot.stellar.org/?addr=${signer.address}`);
          if (!r.ok) io.err("The keys were created, but Friendbot didn't add test XLM. The account may already have some.");
        }
        say(`Account ${signer.address}\nKeys in ${keyFile} (encrypted). Without this file and its passphrase the money is gone: run \`stealthbridge keys backup\`.`, { ok: true, address: signer.address, keyFile });
        return EXIT.ok;
      }
      case "keys address": {
        args();
        await connected(async (c, address, onProgress) => {
          if (o.register) await c.register({ onProgress });
          const me = await c.getShieldedAddress();
          say(`Private address ${me.value}\nStellar account ${address}${me.registered ? " (registered: others can pay it privately)" : " (not registered: share the private address, or use --register)"}`, { ok: true, shieldedAddress: me.value, address, registered: me.registered });
        });
        return EXIT.ok;
      }
      case "keys backup": case "keys restore": {
        const restore = command === "keys" && positionals[1] === "restore";
        const [file] = args("FILE");
        const from = restore ? resolve(file!) : keyFile, to = restore ? keyFile : resolve(file!);
        // Opening it proves that the passphrase fits and the file is whole, before anyone relies on it.
        await FileKeyStore.open(from, await passphrase());
        if (restore) await mkdir(directory, { recursive: true, mode: 0o700 });
        try { await copyFile(from, to, constants.COPYFILE_EXCL); } catch (e) {
          if ((e as { code?: string }).code === "EEXIST") throw new Usage(`${to} already exists. Nothing was changed.`);
          throw e;
        }
        await chmod(to, 0o600);
        say(restore ? `Keys restored to ${to}.` : `Encrypted backup written to ${to}. It opens with the same passphrase.`, { ok: true, file: to });
        return EXIT.ok;
      }
      case "balance": {
        args();
        await connected(async (c) => {
          await c.sync();
          const b = await c.balances();
          const list = (rows: typeof b.private) => rows.map((r) => `${r.amount} ${r.asset}`).join(", ") || "0";
          say(`Private ${list(b.private)}\nPublic  ${list(b.public)}`, { ok: true, private: b.private, public: b.public, syncedThroughLedger: b.syncedThroughLedger });
        });
        return EXIT.ok;
      }
      case "shield": {
        const [amount] = args("AMOUNT");
        await connected(async (c, _a, onProgress) => done(await c.shield(asset, amount!, { onProgress }), `Added ${amount} ${asset} to your private balance. This step is public.`));
        return EXIT.ok;
      }
      case "send": {
        const [to, amount] = args("TO", "AMOUNT");
        await connected(async (c, _a, onProgress) => done(await c.sendPrivately(to!, asset, amount!, { onProgress }), `Sent ${amount} ${asset}. The recipient and the amount are private; your account paid the network fee, so it shows that you used the pool.`));
        return EXIT.ok;
      }
      case "withdraw": {
        const [to, amount] = args("TO", "AMOUNT");
        await connected(async (c, _a, onProgress) => done(await c.withdraw(to!, asset, amount!, { onProgress }), `Withdrew ${amount} ${asset} to ${to}. This step is public.`));
        return EXIT.ok;
      }
      case "history check": {
        args();
        const r = await io.fetch(`${o.history.replace(/\/$/, "")}/health`, {
          signal: AbortSignal.timeout(15_000),
          cache: "no-store",
        }).catch(() => null);
        const h = await r?.json().catch(() => null) as { ready?: unknown; archivedTip?: unknown; lagLedgers?: unknown } | null;
        const archivedTip = ledgerCount(h?.archivedTip);
        const lagLedgers = ledgerCount(h?.lagLedgers);
        const ok = r?.ok === true && h?.ready === true && archivedTip !== null && archivedTip > 0 && lagLedgers !== null;
        const message = ok
          ? `Ready. Archived through ledger ${archivedTip}, ${lagLedgers} behind.`
          : h?.ready === false ? "Not ready. New devices can't catch up on older pool history right now."
            : "Could not verify the history service's progress. Try again later.";
        say(message, { ok, archivedTip, lagLedgers });
        return ok ? EXIT.ok : EXIT.failed;
      }
      case "lock check": {
        args();
        const r = await io.fetch(LOCK);
        if (!r.ok) throw new Error("The published lock couldn't be read. Try again later.");
        const problems = lockProblems(await r.json());
        const pools = await io.poolCode(o.rpc);
        const ok = problems.length === 0;
        say(ok ? `The ${pools.length} pools run the reviewed code, and this version matches the published lock.` : `Don't use this version until it is updated:\n${problems.map((p) => `- ${p}`).join("\n")}`, { ok, problems, pools });
        return ok ? EXIT.ok : EXIT.failed;
      }
      default: throw new Usage(`There is no command "${positionals.slice(0, 2).join(" ")}". See stealthbridge --help.`);
    }
  } catch (e) {
    const usage = e instanceof Usage;
    const code = usage ? "USAGE" : isPrivateError(e) ? e.code : "FAILED";
    const exit = usage ? EXIT.usage : sent ? EXIT.maybeSent : EXIT.failed;
    const text = `${e instanceof Error ? e.message : "Something went wrong."}${sent ? " It may have been sent: run `stealthbridge balance` before trying again." : ""}`;
    if (json) io.out(JSON.stringify({ ok: false, code, message: text, mayHaveBeenSent: sent })); else io.err(text);
    return exit;
  }
}

/** Where this SDK version and the published lock disagree. */
export function lockProblems(lock: unknown): string[] {
  try {
    const rail = (lock as { rails: Record<string, { release: Record<string, string>; upstream: { npmClient: Record<string, string> }; testnetDeployment: { contracts: LockPool[] }; stealthbridgePools?: { contracts: LockPool[] } }> }).rails["personal-shielded-pool"]!;
    const out: string[] = [];
    if (rail.release.testnet !== PERSONAL_SHIELDED_POOL.release.testnet) out.push("the lock no longer allows this version's private payments on Testnet");
    if (UPSTREAM_PIN.version !== rail.upstream.npmClient.version || UPSTREAM_PIN.integrity !== rail.upstream.npmClient.integrity) out.push("the proving client is another version");
    const locked = [...rail.testnetDeployment.contracts, ...(rail.stealthbridgePools?.contracts ?? [])].filter((c) => c.role === "pool");
    for (const p of [...PERSONAL_SHIELDED_POOL.pools, ...PERSONAL_SHIELDED_POOL.stealthbridgePools]) {
      if (locked.find((c) => c.id === p.id)?.wasmSha256 !== p.wasmSha256) out.push(`pool ${p.id} isn't in the lock with the same code`);
    }
    return out;
  } catch { return ["the published lock has another format"]; }
}
interface LockPool { role: string; id: string; wasmSha256: string }
