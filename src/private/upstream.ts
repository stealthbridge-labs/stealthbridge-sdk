/**
 * The part of the upstream browser client (`stellar-private-payments`, pinned
 * 0.5.0, an optional peer dependency) the private module calls. Declared here
 * so the SDK builds without the 130 MB package; the shapes mirror its
 * `js/types/api-types.d.ts` and wasm-bindgen declarations at that version.
 */

export interface UpstreamSigner {
  signMessage(message: string, opts?: unknown): Promise<string | { signedMessage: string }>;
  signTransaction(xdr: string, opts?: unknown): Promise<string | { signedTxXdr: string }>;
  signAuthEntry(xdr: string, opts?: unknown): Promise<string | { signedAuthEntry: string }>;
  getPublicKey?(): Promise<string>;
}

export interface UpstreamExecuteResult { readonly status: string; readonly hashes: string[]; readonly message?: string | undefined; readonly code?: number | undefined }
export interface UpstreamNote { readonly id: string; readonly amount: bigint; readonly spent: boolean; readonly createdAtLedger: number; readonly poolContractId: string }
export interface UpstreamPublicKeys { readonly notePublicKey: string; readonly encryptionPublicKey: string }

export interface UpstreamPool {
  balance(): Promise<bigint>;
  deposit(amount: bigint): Promise<UpstreamExecuteResult>;
  transfer(recipient: string, amount: bigint): Promise<UpstreamExecuteResult>;
  transferToKeys(noteKeyHex: string, encryptionKeyHex: string, amount: bigint): Promise<UpstreamExecuteResult>;
  withdraw(amount: bigint, recipient?: string | null): Promise<UpstreamExecuteResult>;
  notes(): Promise<UpstreamNote[]>;
  tokenDecimals(): Promise<number>;
  free(): void;
}

export interface UpstreamAccount {
  derivePrivacyKeys(): Promise<UpstreamPublicKeys>;
  privacyKeys(): Promise<UpstreamPublicKeys>;
  isRegistered(): Promise<boolean>;
  registerPublicKeys(): Promise<string>;
  pool(options: { poolContract: string }): Promise<UpstreamPool>;
  pendingBalance?(): Promise<bigint>;
  userNotes(limit: number): Promise<UpstreamNote[]>;
  free(): void;
}

export interface UpstreamClient {
  sync(): Promise<void>;
  backgroundSync(): Promise<void>;
  stopBackgroundSync(): void;
  prepareProvers(): Promise<void>;
  proverInfo(): { mode: "serial" | "threaded" | "custom"; threads: number | null };
  account(options: { networkPassphrase: string; userAddress?: string; signerAddress?: string }, signer: UpstreamSigner): Promise<UpstreamAccount>;
  recipientLookup(address: string): Promise<{ readonly entry?: unknown; readonly registryFullySynced: boolean; readonly networkTipLedger: number }>;
  dispose(): void;
}

export interface UpstreamStorage { close(): Promise<void> }

export interface UpstreamModule {
  default: (input?: unknown) => Promise<unknown>;
  Storage: { open(o: { keyProvider: (id: string, purpose: "create" | "open") => Uint8Array | Promise<Uint8Array>; createNew?: boolean; workerUrl?: string }): Promise<UpstreamStorage> };
  Client: { new: (o: Record<string, unknown>) => Promise<UpstreamClient> };
  TX_PROGRESS_EVENT: string;
}

export const UPSTREAM_VERSION = "0.5.0";

export async function loadUpstream(): Promise<UpstreamModule> {
  return (await import("stellar-private-payments")) as unknown as UpstreamModule;
}
