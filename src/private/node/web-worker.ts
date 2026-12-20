/** The web `Worker` interface over a Node worker thread. */
import { resolveObjectURL } from "node:buffer";
import { Worker } from "node:worker_threads";

const running = new Set<NodeWorker>();
export async function stopWorkers(): Promise<void> { await Promise.all([...running].map((w) => w.terminate())); }

/** Node imports modules from `data:` URLs, not from `blob:` ones. */
export const moduleUrl = (source: string | Uint8Array, type = "text/javascript") => `data:${type};base64,${Buffer.from(source as Uint8Array).toString("base64")}`;

export class NodeWorker extends EventTarget {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  #thread: Promise<Worker | null>;
  #ended = false;

  constructor(url: string | URL, directory: string) {
    super();
    const href = String(url);
    // Looked up now: the caller may revoke the URL right after this.
    const blob = href.startsWith("blob:") ? resolveObjectURL(href) : undefined;
    running.add(this);
    this.#thread = (async () => {
      const source = blob ? moduleUrl(new Uint8Array(await blob.arrayBuffer())) : href;
      if (this.#ended) return null;
      const w = new Worker(new URL("./worker-globals.js", import.meta.url), { workerData: { url: source, directory } });
      w.on("message", (data: unknown) => this.#emit(new MessageEvent("message", { data }), this.onmessage));
      w.on("error", (error: Error) => {
        running.delete(this);
        this.#emit(Object.assign(new Event("error"), { message: error.message, error }), this.onerror);
      });
      w.on("exit", () => running.delete(this));
      return w;
    })();
    this.#thread.catch(() => running.delete(this));
  }
  #emit<E extends Event>(event: E, handler: ((e: E) => void) | null) { handler?.call(this, event); this.dispatchEvent(event); }
  postMessage(data: unknown, transfer?: unknown) {
    const list = (Array.isArray(transfer) ? transfer : (transfer as { transfer?: unknown[] } | undefined)?.transfer ?? []) as never[];
    void this.#thread.then((w) => w?.postMessage(data, list));
  }
  async terminate() {
    this.#ended = true;
    running.delete(this);
    await (await this.#thread.catch(() => null))?.terminate();
  }
}

/** Upstream reports every step on the console. A program's output is its own, so only errors pass, on stderr. */
export function errorsOnly(real: Console): Console {
  const quiet = () => undefined;
  return Object.assign(Object.create(real) as Console, { log: quiet, info: quiet, debug: quiet, trace: quiet, warn: quiet, error: (...a: unknown[]) => real.error(...a) });
}
