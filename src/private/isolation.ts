/**
 * Cross-origin isolation and the prover. Upstream 0.5.0 proves on several
 * threads only when the page is cross-origin isolated and has
 * SharedArrayBuffer (`canShareMemory`, js/index.js); otherwise it proves on
 * one thread. Measured with tests/browser/run.mjs, see ARCHITECTURE.md.
 */

/**
 * Response headers for the HTML document that hosts private payments.
 *
 * Document-Isolation-Policy isolates the page itself, so popup wallets
 * (Albedo, xBull web) keep `window.opener` and wallet iframes still load.
 * Never use `Cross-Origin-Opener-Policy: same-origin` with COEP for this:
 * it isolates the page too, but breaks every wallet that answers through a
 * popup. Browsers without Document-Isolation-Policy ignore the header and
 * prove on one thread. `credentialless` lets cross-origin images, fonts and
 * scripts load without a Cross-Origin-Resource-Policy header (sent without
 * cookies), so wallet icons and third-party assets keep working.
 */
export const PROVER_ISOLATION_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Document-Isolation-Policy": "isolate-and-credentialless",
});

/** What this page offers the prover. */
export interface ProverEnvironment {
  /** `globalThis.crossOriginIsolated`. */
  crossOriginIsolated: boolean;
  /** SharedArrayBuffer is available (needs isolation). */
  sharedMemory: boolean;
  /** Logical cores the browser reports. */
  cores: number;
  /**
   * What upstream will pick with default options: "threaded" (one thread per
   * core) or "serial". The connected client's `proverInfo()` is the final
   * answer: a thread pool that fails to start falls back to serial.
   */
  expected: "threaded" | "serial";
}

/** What this page offers the prover, before connecting (for UI estimates and diagnostics). */
export function proverEnvironment(proverThreads?: boolean | number): ProverEnvironment {
  const g = globalThis as { crossOriginIsolated?: boolean; SharedArrayBuffer?: unknown; navigator?: { hardwareConcurrency?: number } };
  const crossOriginIsolated = g.crossOriginIsolated === true;
  const sharedMemory = typeof g.SharedArrayBuffer === "function";
  const cores = Math.max(1, Math.trunc(Number(g.navigator?.hardwareConcurrency)) || 1);
  const wanted = proverThreads === false ? 1 : typeof proverThreads === "number" ? Math.min(proverThreads, cores) : cores;
  return { crossOriginIsolated, sharedMemory, cores, expected: crossOriginIsolated && sharedMemory && wanted > 1 ? "threaded" : "serial" };
}
