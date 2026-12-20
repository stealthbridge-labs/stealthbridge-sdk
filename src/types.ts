import type {
  ApiNetworkStatus, ApiReadiness, ApiTransactionObservation
} from "./generated/api-wire.js";

/** Public ledger models; never a home for keys, notes, witnesses or personal data. */
export type Network = "testnet";
/** The network as StealthBridge's API last saw it. */
export interface NetworkStatus extends ApiNetworkStatus {}
/** A transaction as Stellar RPC reports it; status comes from the chain, never from a client. */
export interface TransactionObservation extends ApiTransactionObservation {}
/** Dependency health only; never evidence that a payment can run. */
export interface Readiness extends ApiReadiness {}
