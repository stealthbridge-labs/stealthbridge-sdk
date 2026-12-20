"use client";
/**
 * React hooks over `@stealthbridge/sdk/private`. Testnet only.
 *
 * The private client can do one thing at a time, so every call from these
 * hooks waits for the one before it. Nothing reports success before Stellar
 * has confirmed the payment.
 */
import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { PrivateError } from "@stealthbridge/sdk/private";
import { PrivateStore, type OperationState, type PrivateStoreClient, type SendInput, type StoreSnapshot } from "./store.js";

export type { OperationError, OperationState, OperationStatus, PrivateStoreClient, SendInput } from "./store.js";

const Context = createContext<PrivateStore | null>(null);

export interface PrivatePaymentsProviderProps {
  /**
   * Your `createPrivateClient(…)` client, or a function that makes it. The
   * function runs once, in the browser, when the first hook needs the client.
   */
  client: PrivateStoreClient | (() => PrivateStoreClient | Promise<PrivateStoreClient>);
  children: ReactNode;
}

/** Put this once around the part of your app that pays privately. */
export function PrivatePaymentsProvider({ client, children }: PrivatePaymentsProviderProps) {
  const [store] = useState(() => new PrivateStore(client));
  return <Context.Provider value={store}>{children}</Context.Provider>;
}

function useStore(): [PrivateStore, StoreSnapshot] {
  const store = useContext(Context);
  if (!store) throw new Error("Use StealthBridge hooks inside <PrivatePaymentsProvider>.");
  return [store, useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)];
}

/**
 * The connected wallet. `connect("varial")` asks it to open the private
 * balance on this device; that can't move funds. `status` is `success` while
 * a wallet is connected.
 */
export function useWallet() {
  const [store, s] = useStore();
  return useMemo(() => ({
    ...s.wallet, wallet: s.wallet.data,
    /** Every supported wallet, installed or not. */
    listWallets: store.listWallets, connect: store.connect, connectSigner: store.connectSigner, disconnect: store.disconnect,
  }), [store, s.wallet]);
}

/** Private and public balances. Read after connecting and after every payment; `refresh()` looks for new payments now. */
export function usePrivateBalance() {
  const [store, s] = useStore();
  return useMemo(() => ({ ...s.balance, balances: s.balance.data, refresh: store.refresh }), [store, s.balance]);
}

/** Payments this device knows about, newest first as the SDK returns them. Kept on this device only. */
export function useReceipts() {
  const [store, s] = useStore();
  return useMemo(() => ({ ...s.receipts, receipts: s.receipts.data ?? [], refresh: store.refresh }), [store, s.receipts]);
}

/**
 * Send privately. `send()` resolves to the receipt once Stellar confirmed the
 * payment, or to null when it failed (see `error`). If `error.mayHaveBeenSent`
 * is true, check the balance before trying again.
 */
export function useSendPrivately() {
  const [store, { wallet }] = useStore();
  type Payment = OperationState<Awaited<ReturnType<PrivateStoreClient["sendPrivately"]>>>;
  // The store replaces this snapshot on each connection, even for the same
  // address. A late result still goes to the caller that initiated the send.
  const [last, setLast] = useState<{ wallet: StoreSnapshot["wallet"]; state: Payment } | null>(null);
  const state = last?.wallet === wallet ? last.state : PrivateStore.idle;
  const send = useCallback((input: SendInput) => {
    const session = store.snapshot().wallet;
    return store.send(input, (next) => {
      if (store.snapshot().wallet === session) setLast({ wallet: session, state: next });
    });
  }, [store]);
  const reset = useCallback(() => setLast(null), []);
  return useMemo(() => ({ ...state, receipt: state.data, send, reset }), [state, send, reset]);
}

/**
 * The client itself for everything else (shield, withdraw, backup). Calls made
 * inside `run` wait their turn and refresh the balance afterwards.
 */
export function usePrivateClient() {
  const [store] = useStore();
  return store.run as <T>(use: (client: PrivateStoreClient) => Promise<T>) => Promise<T>;
}

export type { PrivateError };
