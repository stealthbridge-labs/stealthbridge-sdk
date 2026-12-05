// Runs inside the browser. Bundled by run.mjs with esbuild; the upstream
// client stays unbundled (import map) so its workers and WASM resolve.
import { createPrivateClient } from "../../dist/private/index.js";

const Sdk = globalThis.StellarSdk;

/** A wallet-equivalent signer for a disposable local test key. */
function keypairSigner(secret, passphrase) {
  const kp = Sdk.Keypair.fromSecret(secret);
  const b64 = (u8) => btoa(String.fromCharCode(...u8));
  const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return {
    address: kp.publicKey(),
    async signTransaction(xdr) {
      const tx = Sdk.TransactionBuilder.fromXDR(xdr, passphrase);
      tx.sign(kp);
      return tx.toXDR();
    },
    async signAuthEntry(preimageXdr) {
      const raw = Uint8Array.from(atob(preimageXdr), (c) => c.charCodeAt(0));
      return b64(kp.sign(Sdk.hash(raw)));
    },
    async signMessage(message) {
      const digest = await sha256(new TextEncoder().encode("Stellar Signed Message:\n" + message));
      return b64(kp.sign(digest));
    },
  };
}

/** A wallet without SEP-53 (Albedo, Rabet, Ledger, Trezor): no signMessage. */
function withoutSignMessage(signer) {
  const { signMessage: _drop, ...rest } = signer;
  return rest;
}

function makeClient(setup) {
  return createPrivateClient({
    network: "testnet",
    rpcUrl: new URL("/rpc", location.href).href,
    networkPassphrase: setup.networkPassphrase,
    deployment: setup.deployment,
    pools: { XLM: setup.pool },
    circuitsBaseUrl: new URL("/node_modules/stellar-private-payments/dist/circuits/", location.href).href,
    circuitLock: setup.circuitLock,
  });
}

window.harness = {
  create(setup) {
    window.client ??= makeClient(setup);
  },
  async connect({ secret, deviceKey = false, setup }) {
    window.client ??= makeClient(setup);
    const client = window.client;
    const signer = keypairSigner(secret, setup.networkPassphrase);
    const t0 = performance.now();
    const caps = await client.connectSigner(deviceKey ? "albedo" : "varial", deviceKey ? withoutSignMessage(signer) : signer);
    return { caps, connectMs: performance.now() - t0, isolated: globalThis.crossOriginIsolated, prover: client.proverInfo() };
  },
  async backupText(passphrase) { return (await window.client.backupKeys(passphrase)).text(); },
  async restore(text, passphrase) { await window.client.restoreKeys(new Blob([text]), passphrase); },
  async op(name, ...args) {
    const stages = [];
    let proveStart = null, proveEnd = null;
    const t0 = performance.now();
    const onProgress = (e) => {
      if (e.stage !== "proving") console.info(`[progress] ${name} ${JSON.stringify(e)}`);
      stages.push({ ...e, at: Math.round(performance.now() - t0) });
      if (e.stage === "proving" && proveStart === null) proveStart = performance.now();
      if (e.stage !== "proving" && proveStart !== null && proveEnd === null) proveEnd = performance.now();
    };
    // Time proving from upstream's own events: "prove" until its next stage
    // (sync_wait, simulate, sign, submit), so indexer waits are not counted.
    let rawStart = null, rawProving = 0;
    const raw = (ev) => {
      const stage = ev.detail?.stage;
      if (stage === "prove") rawStart ??= performance.now();
      else if (rawStart !== null) { rawProving += performance.now() - rawStart; rawStart = null; }
    };
    addEventListener("stellar-private-payments:tx-progress", raw);
    let receipt;
    try { receipt = await window.client[name](...args, { onProgress }); }
    finally { removeEventListener("stellar-private-payments:tx-progress", raw); }
    if (rawStart !== null) rawProving += performance.now() - rawStart;
    return { receipt, totalMs: performance.now() - t0, provingMs: proveStart === null ? null : rawProving,
      appProvingMs: proveStart === null ? null : (proveEnd ?? performance.now()) - proveStart, stages };
  },
  async call(name, ...args) { return window.client[name](...args); },
  async walletProbe(walletOrigin) {
    // Popup wallets reply through window.opener; iframes need to load under COEP.
    const popup = window.open(walletOrigin + "/popup", "wallet", "width=300,height=300");
    const popupReply = await new Promise((r) => {
      const t = setTimeout(() => r(false), 4000);
      addEventListener("message", (e) => { if (e.data?.wallet === "signed") { clearTimeout(t); r(true); } }, { once: false });
    });
    popup?.close();
    const frame = document.createElement("iframe");
    frame.src = walletOrigin + "/frame";
    const iframeLoaded = await new Promise((r) => {
      const t = setTimeout(() => r(false), 4000);
      addEventListener("message", (e) => { if (e.data?.wallet === "iframe-loaded") { clearTimeout(t); r(true); } });
      document.body.append(frame);
    });
    const imageLoaded = await new Promise((r) => {
      const img = new Image();
      img.onload = () => r(true); img.onerror = () => r(false);
      img.src = walletOrigin + "/icon.svg";
    });
    return { popupReply, iframeLoaded, imageLoaded, popupOpened: !!popup };
  },
};
document.title = "ready";
