import { NextResponse, type NextRequest } from "next/server";
import { HISTORY_URL, HORIZON_URL, RPC_URL } from "./lib/settings";

/** The Content-Security-Policy of every page, with a fresh nonce for Next.js's own scripts. */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV === "development";
  const connect = [RPC_URL, HORIZON_URL, HISTORY_URL].map((url) => new URL(url).origin);
  const policy = [
    "default-src 'self'",
    // blob: the SDK checks every file of the proving client against pinned hashes and runs the checked copy from a Blob URL.
    // 'wasm-unsafe-eval': the prover is WebAssembly. This doesn't allow JavaScript's eval.
    `script-src 'self' 'nonce-${nonce}' blob: 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
    // blob: proving and the encrypted note database run in workers, started from the checked copies.
    "worker-src 'self' blob:",
    // Stellar's RPC, Horizon for public balances, and the history service. Add your wallets' own servers if they need one.
    `connect-src 'self' blob: ${connect.join(" ")}${dev ? " ws:" : ""}`,
    // The wallet kit sets styles and shows wallet icons.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://stellar.creit.tech",
    "frame-src https://albedo.link", // Albedo opens in a frame
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy); // Next.js reads the nonce from here
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|spp/|favicon\\.ico).*)"] };
