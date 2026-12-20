/** The state behind the hooks, without React. */
import {
  isPrivateError, PrivateError,
  type Balances, type PrivateAsset, type PrivateClient, type ProgressEvent, type Receipt, type SpendOptions, type StellarSigner, type WalletCapabilities, type WalletId, type WalletOption,
} from "@stealthbridge/sdk/private";

/** What `createPrivateClient` returns. */
export type PrivateStoreClient = PrivateClient & {
  connectSigner(walletId: WalletId, signer: StellarSigner, opts?: { hardware?: boolean; name?: string }): Promise<WalletCapabilities>;
};

export type OperationStatus = "idle" | "working" | "success" | "error";
/** An SDK error with a stable `code`, and whether the payment may have reached the network before it failed. */
export type OperationError = PrivateError & { readonly mayHaveBeenSent: boolean };
export interface OperationState<T> {
  status: OperationStatus;
  error: OperationError | null;
  /** The SDK's latest progress event while working. Proving reports elapsed time, never a made-up percentage. */
  progress: ProgressEvent | null;
  data: T | null;
}
export interface SendInput {
  /** A shielded address (`sbz1:…`) or a registered `G…` account. */
  to: string;
  asset: PrivateAsset;
  /** A decimal string, such as "12.50". */
  amount: string;
  hideSender?: boolean;
  signal?: AbortSignal;
}
export interface StoreSnapshot {
  wallet: OperationState<WalletCapabilities>;
  balance: OperationState<Balances>;
  receipts: OperationState<Receipt[]>;
}

const idle: OperationState<never> = Object.freeze({ status: "idle", error: null, progress: null, data: null });
const working = <T>(data: T | null = null, progress: ProgressEvent | null = null): OperationState<T> => ({ status: "working", error: null, progress, data });
const success = <T>(data: T): OperationState<T> => ({ status: "success", error: null, progress: null, data });
const failed = <T>(cause: unknown, sent: boolean, data: T | null = null): OperationState<T> => {
  // A failure the SDK didn't name is most often a lost connection; the original stays in `cause`.
  const error = isPrivateError(cause) ? cause : new PrivateError("NETWORK", "Something went wrong. Check your connection and try again.", { cause });
  return { status: "error", error: Object.assign(error, { mayHaveBeenSent: sent }), progress: null, data };
};
const SENT = new Set<ProgressEvent["stage"]>(["submitting", "awaiting-confirmation", "confirmed"]);

export class PrivateStore {
  static readonly idle = idle;
  #state: StoreSnapshot = { wallet: idle, balance: idle, receipts: idle };
  readonly #listeners = new Set<() => void>();
  #queue: Promise<unknown> = Promise.resolve();
  #client: Promise<PrivateStoreClient> | null = null;
  constructor(private readonly source: PrivateStoreClient | (() => PrivateStoreClient | Promise<PrivateStoreClient>)) {}

  readonly subscribe = (fn: () => void) => { this.#listeners.add(fn); return () => { this.#listeners.delete(fn); }; };
  readonly snapshot = () => this.#state;
  #set(next: Partial<StoreSnapshot>) { this.#state = { ...this.#state, ...next }; for (const fn of this.#listeners) fn(); }

  /** One call at a time: the client is a single WebAssembly object and refuses to be used twice at once. */
  #exclusive<T>(use: (client: PrivateStoreClient) => Promise<T>): Promise<T> {
    const next = this.#queue.then(async () => {
      if (!this.#client) {
        const made = Promise.resolve(typeof this.source === "function" ? this.source() : this.source);
        this.#client = made;
        made.catch(() => { if (this.#client === made) this.#client = null; });
      }
      return use(await this.#client);
    });
    this.#queue = next.catch(() => undefined);
    return next;
  }

  readonly listWallets = (): Promise<WalletOption[]> => this.#exclusive((c) => c.listWallets());
  readonly connect = (walletId: WalletId) => this.#connect((c) => c.connect(walletId));
  readonly connectSigner = (walletId: WalletId, signer: StellarSigner) => this.#connect((c) => c.connectSigner(walletId, signer));

  async #connect(open: (c: PrivateStoreClient) => Promise<WalletCapabilities>): Promise<WalletCapabilities | null> {
    this.#set({ wallet: working<WalletCapabilities>(), balance: idle, receipts: idle });
    try {
      const wallet = await this.#exclusive(open);
      this.#set({ wallet: success(wallet) });
      void this.refresh();
      return wallet;
    } catch (e) { this.#set({ wallet: failed(e, false) }); return null; }
  }

  readonly disconnect = async (): Promise<void> => {
    await this.#exclusive(async (c) => {
      // Forget what was shown first: it must not outlive the session.
      this.#set({ wallet: idle, balance: idle, receipts: idle });
      await c.disconnect();
    });
  };

  readonly refresh = async (): Promise<void> => {
    if (this.#state.wallet.status !== "success") return;
    await this.#exclusive(async (c) => {
      const wallet = this.#state.wallet.data;
      if (!wallet) return;
      const { balance, receipts } = this.#state;
      this.#set({ balance: working(balance.data), receipts: working(receipts.data) });
      try {
        await c.sync();
        const b = await c.balances(), r = await c.receipts();
        if (this.#state.wallet.data === wallet) this.#set({ balance: success(b), receipts: success(r) });
      } catch (e) {
        if (this.#state.wallet.data !== wallet) return;
        // Pool history that doesn't match the chain can't be trusted, so nothing read earlier stays up.
        const keep = !isPrivateError(e, "HISTORY_MISMATCH");
        this.#set({ balance: failed(e, false, keep ? balance.data : null), receipts: failed(e, false, keep ? receipts.data : null) });
      }
    });
  };

  readonly send = async (input: SendInput, report: (state: OperationState<Receipt>) => void): Promise<Receipt | null> => {
    let sent = false;
    report(working<Receipt>());
    try {
      const receipt = await this.#exclusive((c) => {
        const o: SpendOptions = { onProgress: (p) => { sent ||= SENT.has(p.stage); report(working<Receipt>(null, p)); } };
        if (input.hideSender !== undefined) o.hideSender = input.hideSender;
        if (input.signal) o.signal = input.signal;
        return c.sendPrivately(input.to, input.asset, input.amount, o);
      });
      report(success(receipt));
      return receipt;
    } catch (e) { report(failed(e, sent)); return null; } finally { void this.refresh(); }
  };

  readonly run = async <T>(use: (client: PrivateStoreClient) => Promise<T>): Promise<T> => {
    try { return await this.#exclusive(use); } finally { void this.refresh(); }
  };
}
