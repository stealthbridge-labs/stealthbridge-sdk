// Static server for the browser harness. Serves this directory, proxies
// /rpc and /horizon to the network (local quickstart or Testnet; same
// origin, so COEP never blocks them), and sets the cross-origin isolation headers for one mode:
//   plain    – no isolation: upstream picks the serial prover
//   isolated – COOP same-origin + COEP require-corp: threaded prover
//   dip      – Document-Isolation-Policy: isolate-and-require-corp (Chromium 137+): isolated without COOP
//   dip-cl   – Document-Isolation-Policy: isolate-and-credentialless (the SDK's PROVER_ISOLATION_HEADERS)
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
  ".json": "application/json", ".bin": "application/octet-stream", ".r1cs": "application/octet-stream" };

export const MODES = {
  plain: {},
  isolated: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
  dip: { "Document-Isolation-Policy": "isolate-and-require-corp" },
  "dip-cl": { "Document-Isolation-Policy": "isolate-and-credentialless" },
};

export function startServer({ mode, port, rpcUrl = "http://127.0.0.1:8000/rpc", horizonUrl = "http://127.0.0.1:8000", extra = {} }) {
  const headers = { ...MODES[mode], "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "no-store" };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/rpc") || url.pathname.startsWith("/horizon")) {
      const target = url.pathname.startsWith("/rpc")
        ? new URL(rpcUrl)
        : new URL(horizonUrl.replace(/\/$/, "") + url.pathname.slice("/horizon".length) + url.search);
      const request = target.protocol === "https:" ? httpsRequest : httpRequest;
      const p = request(target, { method: req.method, headers: { "content-type": req.headers["content-type"] ?? "application/json" } }, (r) => {
        res.writeHead(r.statusCode ?? 502, { ...headers, "content-type": r.headers["content-type"] ?? "application/json" });
        r.pipe(res);
      });
      p.on("error", () => { res.writeHead(502, headers); res.end(); });
      req.pipe(p);
      return;
    }
    if (extra[url.pathname]) { res.writeHead(200, { ...headers, "content-type": "application/json" }); res.end(extra[url.pathname]); return; }
    const file = path.join(ROOT, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    try {
      if (!(await stat(file)).isFile()) throw new Error("not a file");
      res.writeHead(200, { ...headers, "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
      res.end(await readFile(file));
    } catch { res.writeHead(404, headers); res.end(); }
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

/** A different origin standing in for a popup wallet (Albedo, xBull web) or a wallet iframe (WalletConnect verify). */
export function startWalletOrigin(port) {
  const page = `<!doctype html><script>
    const ok = !!window.opener;
    if (window.opener) window.opener.postMessage({ wallet: "signed" }, "*");
    if (window.parent !== window) window.parent.postMessage({ wallet: "iframe-loaded" }, "*");
    document.title = ok ? "opener" : "no-opener";
  </script>`;
  // A wallet icon served without Cross-Origin-Resource-Policy, like most wallet CDNs.
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>`;
  const server = createServer((req, res) => {
    if (req.url === "/icon.svg") { res.writeHead(200, { "content-type": "image/svg+xml" }); res.end(icon); return; }
    res.writeHead(200, { "content-type": "text/html" }); res.end(page);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
