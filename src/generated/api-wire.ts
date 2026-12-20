/** AUTO-GENERATED from specs/backend-openapi.v0.3.yaml.
 * Mirror of stealthbridge-backend api/openapi.yaml (byte-for-byte).
 * Run: npm run generate:api-types; edit the pinned schema only after review.
 * Types alone are not runtime validators or permission to move money.
 */
/** Why a request failed. */
export interface ApiErrorDetail {
  code: "INVALID_REQUEST" | "UNAUTHORIZED" | "NOT_FOUND" | "RATE_LIMITED" | "UPSTREAM_UNAVAILABLE" | "DEPENDENCY_UNAVAILABLE" | "FEATURE_DISABLED" | "REQUEST_FAILED";
  message: string;
}

/** The API's error answer. */
export interface ApiErrorEnvelope {
  error: ApiErrorDetail;
  trace_id: string;
  details?: ApiReadiness;
}

/** The network as the API last saw it. */
export interface ApiNetworkStatus {
  network: "testnet";
  passphrase: string;
  protocol_version: number;
  ledger_sequence: number;
  ledger_closed_at_unix: string;
  ledger_hash: string;
  source: "stellar-rpc";
}

/** Whether the API and what it depends on are up. */
export interface ApiReadiness {
  status: "ready" | "degraded";
  stellar_rpc: "connected" | "unavailable";
  database: "connected" | "schema-behind" | "unavailable" | "not-configured";
  payments: "disabled";
}

/** A transaction as the API found it on the ledger. */
export interface ApiTransactionObservation {
  hash: string;
  status: "SUCCESS" | "FAILED";
  ledger: number;
  closed_at_unix: string;
  latest_ledger: number;
  source: "stellar-rpc";
}

