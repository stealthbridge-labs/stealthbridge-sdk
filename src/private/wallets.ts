/**
 * Every Stellar wallet behind one signer, through Stellar Wallets Kit 2.8.0
 * (JSR `@creit-tech/stellar-wallets-kit`, an optional peer dependency loaded
 * only when the app lists or connects wallets).
 */
import { PrivateError } from "./errors.js";
import type { StellarSigner, WalletId, WalletOption } from "./types.js";

/** How a wallet is loaded and what it can do. */
export interface WalletSpec {
  /** Kit module `productId` (differs from our id for Ledger, Trezor and Bitget). */
  kitId: string;
  name: string;
  kind: WalletOption["kind"];
  module: string;
  className: string;
  /** False when the kit module refuses signMessage outright (2.8.0 source). */
  signMessage: boolean;
}

/** The supported wallets by id. */
export const WALLETS: Readonly<Record<string, WalletSpec>> = Object.freeze({
  varial: { kitId: "varial", name: "Varial (formerly Freighter)", kind: "extension", module: "varial", className: "VarialModule", signMessage: true },
  xbull: { kitId: "xbull", name: "xBull", kind: "extension", module: "xbull", className: "xBullModule", signMessage: true },
  lobstr: { kitId: "lobstr", name: "LOBSTR", kind: "extension", module: "lobstr", className: "LobstrModule", signMessage: true },
  albedo: { kitId: "albedo", name: "Albedo", kind: "web", module: "albedo", className: "AlbedoModule", signMessage: false },
  rabet: { kitId: "rabet", name: "Rabet", kind: "extension", module: "rabet", className: "RabetModule", signMessage: false },
  hana: { kitId: "hana", name: "Hana", kind: "extension", module: "hana", className: "HanaModule", signMessage: true },
  "hot-wallet": { kitId: "hot-wallet", name: "HOT Wallet", kind: "web", module: "hotwallet", className: "HotWalletModule", signMessage: true },
  klever: { kitId: "klever", name: "Klever", kind: "extension", module: "klever", className: "KleverModule", signMessage: true },
  onekey: { kitId: "onekey", name: "OneKey", kind: "extension", module: "onekey", className: "OneKeyModule", signMessage: true },
  bitget: { kitId: "BitgetWallet", name: "Bitget Wallet", kind: "extension", module: "bitget", className: "BitgetModule", signMessage: true },
  ledger: { kitId: "LEDGER", name: "Ledger", kind: "hardware", module: "ledger", className: "LedgerModule", signMessage: false },
  trezor: { kitId: "TREZOR", name: "Trezor", kind: "hardware", module: "trezor", className: "TrezorModule", signMessage: false },
  wallet_connect: { kitId: "wallet_connect", name: "WalletConnect", kind: "mobile", module: "wallet-connect", className: "WalletConnectModule", signMessage: true },
});

/** Settings for the wallet picker. */
export interface WalletKitOptions {
  networkPassphrase: string;
  /** Required for WalletConnect (Reown project id); without it WalletConnect is not offered. */
  walletConnect?: { projectId: string; name: string; description: string; url: string; icons: string[] };
  /** Required by Trezor Connect. */
  trezor?: { appUrl: string; appName: string; email: string };
}

/** The subset of the kit's static API we call. */
interface Kit {
  init(params: { modules: unknown[]; network?: string }): void;
  setWallet(id: string): void;
  refreshSupportedWallets(): Promise<Array<{ id: string; isAvailable: boolean; icon?: string }>>;
  fetchAddress(): Promise<{ address: string }>;
  signTransaction(xdr: string, o: { networkPassphrase: string; address: string }): Promise<{ signedTxXdr: string }>;
  signAuthEntry(xdr: string, o: { networkPassphrase: string; address: string }): Promise<{ signedAuthEntry: string }>;
  signMessage(m: string, o: { networkPassphrase: string; address: string }): Promise<{ signedMessage: string }>;
  disconnect(): Promise<void>;
}

/** Static imports so bundlers can resolve each module; loaded on first use. */
const MODULE_LOADERS: Record<string, () => Promise<Record<string, unknown>>> = {
  varial: () => import("@creit-tech/stellar-wallets-kit/modules/varial"),
  xbull: () => import("@creit-tech/stellar-wallets-kit/modules/xbull"),
  lobstr: () => import("@creit-tech/stellar-wallets-kit/modules/lobstr"),
  albedo: () => import("@creit-tech/stellar-wallets-kit/modules/albedo"),
  rabet: () => import("@creit-tech/stellar-wallets-kit/modules/rabet"),
  hana: () => import("@creit-tech/stellar-wallets-kit/modules/hana"),
  hotwallet: () => import("@creit-tech/stellar-wallets-kit/modules/hotwallet"),
  klever: () => import("@creit-tech/stellar-wallets-kit/modules/klever"),
  onekey: () => import("@creit-tech/stellar-wallets-kit/modules/onekey"),
  bitget: () => import("@creit-tech/stellar-wallets-kit/modules/bitget"),
  ledger: () => import("@creit-tech/stellar-wallets-kit/modules/ledger"),
  trezor: () => import("@creit-tech/stellar-wallets-kit/modules/trezor"),
  "wallet-connect": () => import("@creit-tech/stellar-wallets-kit/modules/wallet-connect"),
};

/** Map a wallet error to PrivateError; SEP-43 code -4 is a user rejection. */
export function walletError(e: unknown, action: string): PrivateError {
  const err = e as { code?: number; message?: string } | undefined;
  if (err?.code === -4 || /reject|denied|declin|cancel|closed the modal/i.test(String(err?.message ?? ""))) {
    return new PrivateError("WALLET_REJECTED", `The wallet declined to ${action}.`, { cause: e });
  }
  if (err?.code === -3) return new PrivateError("UNSUPPORTED_WALLET", `This wallet cannot ${action}.`, { cause: e });
  return new PrivateError("NETWORK", `The wallet could not ${action}: ${err?.message ?? String(e)}`, { cause: e });
}

export class WalletKitAdapter {
  readonly #options: WalletKitOptions;
  #kit: Promise<Kit> | null = null;

  constructor(options: WalletKitOptions) { this.#options = options; }

  #ids(): string[] {
    return Object.keys(WALLETS).filter((id) =>
      (id !== "wallet_connect" || this.#options.walletConnect) && (id !== "trezor" || this.#options.trezor));
  }

  /** Wallet ids whose module failed to load in this browser, with the reason. */
  readonly #failed = new Map<string, string>();

  async #load(): Promise<Kit> {
    this.#kit ??= (async () => {
      let sdk: { StellarWalletsKit: Kit };
      try {
        sdk = await import("@creit-tech/stellar-wallets-kit/sdk") as { StellarWalletsKit: Kit };
      } catch (cause) {
        this.#kit = null;
        throw new PrivateError("UNSUPPORTED_WALLET", "Stellar Wallets Kit is not installed or failed to load.", { cause });
      }
      // Load each wallet on its own: one module that cannot load in this
      // browser (or bundle) makes that wallet unavailable, not the whole list.
      const modules = (await Promise.all(this.#ids().map(async (id) => {
        const spec = WALLETS[id]!;
        try {
          const mod = await MODULE_LOADERS[spec.module]!();
          const Ctor = mod[spec.className] as new (opts?: unknown) => unknown;
          if (id === "wallet_connect") {
            const wc = this.#options.walletConnect!;
            // Testnet only: never offer a pubnet WalletConnect session.
            return new Ctor({ projectId: wc.projectId, metadata: { name: wc.name, description: wc.description, url: wc.url, icons: wc.icons }, allowedChains: ["stellar:testnet"] });
          }
          if (id === "trezor") return new Ctor(this.#options.trezor);
          return new Ctor();
        } catch (e) {
          this.#failed.set(id, String((e as Error)?.message ?? e));
          return null;
        }
      }))).filter((m) => m !== null);
      sdk.StellarWalletsKit.init({ modules, network: this.#options.networkPassphrase });
      return sdk.StellarWalletsKit;
    })();
    return this.#kit;
  }

  /** Wallets that could not load here, and why (for diagnostics, not for users). */
  unavailable(): ReadonlyMap<string, string> { return this.#failed; }

  async list(): Promise<WalletOption[]> {
    const kit = await this.#load();
    const found = new Map((await kit.refreshSupportedWallets()).map((w) => [w.id, w]));
    return this.#ids().map((id) => {
      const spec = WALLETS[id]!;
      const w = found.get(spec.kitId);
      const option: WalletOption = { id, name: spec.name, installed: w?.isAvailable ?? false, kind: spec.kind };
      if (w?.icon) option.icon = w.icon;
      return option;
    });
  }

  /** Connect and return a signer bound to the connected account. */
  async connect(walletId: WalletId): Promise<{ signer: StellarSigner; spec: WalletSpec }> {
    const spec = WALLETS[walletId];
    if (!spec || !this.#ids().includes(walletId)) {
      throw new PrivateError("UNSUPPORTED_WALLET", `Unknown or unconfigured wallet "${walletId}".`);
    }
    const kit = await this.#load();
    if (this.#failed.has(walletId)) {
      throw new PrivateError("UNSUPPORTED_WALLET", `${spec.name} could not be loaded in this browser.`);
    }
    let address: string;
    try {
      kit.setWallet(spec.kitId);
      ({ address } = await kit.fetchAddress());
    } catch (e) { throw walletError(e, "connect"); }
    const networkPassphrase = this.#options.networkPassphrase;
    const signer: StellarSigner = {
      address,
      async signTransaction(xdr) {
        try { return (await kit.signTransaction(xdr, { networkPassphrase, address })).signedTxXdr; } catch (e) { throw walletError(e, "sign the transaction"); }
      },
      async signAuthEntry(entry) {
        try { return (await kit.signAuthEntry(entry, { networkPassphrase, address })).signedAuthEntry; } catch (e) { throw walletError(e, "sign the authorization"); }
      },
    };
    if (spec.signMessage) {
      signer.signMessage = async (message) => {
        try { return (await kit.signMessage(message, { networkPassphrase, address })).signedMessage; } catch (e) { throw walletError(e, "sign the message"); }
      };
    }
    return { signer, spec };
  }

  async disconnect(): Promise<void> {
    if (this.#kit) await (await this.#kit).disconnect();
  }
}
