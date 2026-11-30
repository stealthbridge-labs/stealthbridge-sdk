import {
  ApiError,
  StealthBridgeClient,
  createBrowserBridgeClient,
  createSameOriginBridgeClient,
  type BrowserBridgeOptions,
  SDK_VERSION,
  type ClientConfig,
  type Network,
  type NetworkStatus,
  type Readiness,
  type TransactionObservation,
  type FeatureReadiness,
  type RailNetwork,
  assertRailEnabled,
  PERSONAL_SHIELDED_POOL,
} from "@stealthbridge/sdk";

const network: Network = "testnet";
const config: ClientConfig = { apiBaseUrl: "https://api.example", network };
const client = new StealthBridgeClient(config);
const status: Promise<NetworkStatus> = client.network();
const ready: Promise<Readiness> = client.readiness();
const features: Promise<FeatureReadiness> = client.featureReadiness();
const observation: Promise<TransactionObservation> = client.transaction("ab".repeat(32));
const error: Error = new ApiError(503, "/v1/network");

const browserOptions: BrowserBridgeOptions = { basePath: "/api/bridge", timeoutMs: 5000, maxRetries: 1 };
const browserClient: StealthBridgeClient = createBrowserBridgeClient(browserOptions);
const sameOriginClient: StealthBridgeClient = createSameOriginBridgeClient();
const version: string = SDK_VERSION;
const railNetwork: RailNetwork = "testnet";
assertRailEnabled("personal-shielded-pool", railNetwork);
const mainnet: "GO" | "NO_GO" = PERSONAL_SHIELDED_POOL.release.mainnet;

void [status, ready, features, observation, error, browserClient, sameOriginClient, version, mainnet];

// The declaration must preserve the package's testnet-only constraint.
// @ts-expect-error "public" is intentionally not part of Network.
const unsupportedNetwork: Network = "public";
void unsupportedNetwork;
// @ts-expect-error The rail gate needs an explicit network; there is no default.
assertRailEnabled("personal-shielded-pool");
// @ts-expect-error The public payment API was removed.
client.corridors();
