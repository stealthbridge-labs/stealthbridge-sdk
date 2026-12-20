/**
 * What upstream's browser client needs inside a Node worker thread: the names
 * of a web worker (`self`, `postMessage`, `message` events) and its private
 * file storage. Everything here lives in that thread only; the program using
 * the SDK keeps its own globals.
 *
 * Files are the ones a browser keeps in its origin-private file system:
 * upstream's note database, which upstream encrypts itself.
 */
import { closeSync, constants, fstatSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { NodeWorker, errorsOnly } from "./web-worker.js";

const g = globalThis as unknown as Record<string, unknown>;
const { url, directory } = workerData as { url: string; directory: string };

/** Node's fetch doesn't read files. The bytes are still checked against the pinned hashes by the code that asked. */
export function fetchWithFiles(original: typeof fetch): typeof fetch {
  return async (input, init) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!href.startsWith("file:")) return original(input, init);
    try { return new Response(new Uint8Array(readFileSync(fileURLToPath(href)))); } catch { return new Response(null, { status: 404 }); }
  };
}

const named = (name: string) => {
  if (!name || name === "." || name === ".." || /[/\\\0]/.test(name)) throw new TypeError("Invalid name.");
  return name;
};
const missing = () => new DOMException("No such entry.", "NotFoundError");
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return null; } };

class FileHandle {
  readonly kind = "file";
  constructor(readonly name: string, readonly path: string) {}
  async createSyncAccessHandle() {
    const fd = openSync(this.path, constants.O_RDWR);
    const view = (b: ArrayBufferView | ArrayBuffer) => (ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b));
    let at = 0, open = true;
    return {
      read(b: ArrayBufferView, o?: { at?: number }) { const v = view(b), from = o?.at ?? at, n = readSync(fd, v, 0, v.length, from); at = from + n; return n; },
      write(b: ArrayBufferView, o?: { at?: number }) {
        const v = view(b), from = o?.at ?? at;
        let n = 0;
        while (n < v.length) n += writeSync(fd, v, n, v.length - n, from + n);
        at = from + n;
        return n;
      },
      truncate(size: number) { ftruncateSync(fd, size); at = Math.min(at, size); },
      getSize: () => fstatSync(fd).size,
      flush() { fsyncSync(fd); },
      close() { if (open) { open = false; closeSync(fd); } },
    };
  }
}

class DirectoryHandle {
  readonly kind = "directory";
  constructor(readonly name: string, readonly path: string) {}
  async getDirectoryHandle(name: string, o?: { create?: boolean }) {
    const path = join(this.path, named(name));
    if (isFile(path) === null) { if (!o?.create) throw missing(); mkdirSync(path, { mode: 0o700 }); }
    return new DirectoryHandle(name, path);
  }
  async getFileHandle(name: string, o?: { create?: boolean }) {
    const path = join(this.path, named(name));
    if (isFile(path) === null) { if (!o?.create) throw missing(); closeSync(openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR, 0o600)); }
    return new FileHandle(name, path);
  }
  async removeEntry(name: string, o?: { recursive?: boolean }) {
    const path = join(this.path, named(name));
    if (isFile(path) === null) throw missing();
    rmSync(path, { recursive: o?.recursive === true });
  }
  async *entries(): AsyncGenerator<[string, FileHandle | DirectoryHandle]> {
    for (const name of readdirSync(this.path)) {
      const path = join(this.path, name);
      yield [name, isFile(path) ? new FileHandle(name, path) : new DirectoryHandle(name, path)];
    }
  }
  async *keys() { for await (const [name] of this.entries()) yield name; }
  async *values() { for await (const [, handle] of this.entries()) yield handle; }
  [Symbol.asyncIterator]() { return this.entries(); }
}

const is = (test: (v: unknown) => boolean) => class { static [Symbol.hasInstance](v: unknown) { return test(v); } };
const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

const events = new EventTarget();
/** Messages that came before anyone listened, as a web worker would keep them. */
let early: unknown[] | null = [];
const deliver = (data: unknown) => {
  const event = new MessageEvent("message", { data });
  (g.onmessage as ((e: MessageEvent) => void) | null)?.call(globalThis, event);
  events.dispatchEvent(event);
};
const listening = () => {
  if (!early) return;
  const held = early;
  early = null;
  queueMicrotask(() => held.forEach(deliver));
};
parentPort!.on("message", (data: unknown) => { if (early) early.push(data); else deliver(data); });

let handler: unknown = null;
Object.defineProperty(globalThis, "onmessage", { configurable: true, get: () => handler, set(v: unknown) { handler = v; if (v) listening(); } });
set("self", globalThis);
set("console", errorsOnly(console));
set("postMessage", (data: unknown, transfer?: unknown) => parentPort!.postMessage(data, (Array.isArray(transfer) ? transfer : (transfer as { transfer?: unknown[] } | undefined)?.transfer ?? []) as never[]));
set("addEventListener", (type: string, fn: EventListener, o?: AddEventListenerOptions) => { events.addEventListener(type, fn, o); if (type === "message") listening(); });
set("removeEventListener", (type: string, fn: EventListener) => events.removeEventListener(type, fn));
set("dispatchEvent", (e: Event) => events.dispatchEvent(e));
set("close", () => process.exit());
set("DedicatedWorkerGlobalScope", is((v) => v === globalThis));
set("WorkerGlobalScope", is((v) => v === globalThis));
set("Window", is(() => false));
// Upstream's database looks for these names before it uses the file storage.
set("FileSystemDirectoryHandle", DirectoryHandle);
set("FileSystemFileHandle", FileHandle);
set("FileSystemSyncAccessHandle", class {});
set("crossOriginIsolated", true);
set("navigator", { hardwareConcurrency: (g.navigator as { hardwareConcurrency?: number } | undefined)?.hardwareConcurrency ?? 1, storage: { getDirectory: async () => new DirectoryHandle("", directory) } });
set("fetch", fetchWithFiles(globalThis.fetch.bind(globalThis)));
set("Worker", class extends NodeWorker { constructor(u: string | URL) { super(u, directory); } });

await import(url);
