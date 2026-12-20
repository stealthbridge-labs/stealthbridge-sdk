import assert from "node:assert/strict";
import { ApiError, StealthBridgeClient, createBrowserBridgeClient, SDK_VERSION, canonicalStellarAccountAddress, assertRailEnabled } from "@stealthbridge/sdk";

const hash = "0123456789abcdef".repeat(4);
const responses = {
  "/health": { service: "stealthbridge", status: "ok" },
  "/v1/network": {
    network: "testnet",
    passphrase: "Test SDF Network ; September 2015",
    protocol_version: 23,
    ledger_sequence: 123,
    ledger_closed_at_unix: "1760000000",
    ledger_hash: "ab".repeat(32),
    source: "stellar-rpc"
  },
  "/ready": { status: "ready", stellar_rpc: "connected", database: "connected", payments: "disabled" },
  [`/v1/transactions/${hash}`]: {
    hash,
    status: "SUCCESS",
    ledger: 123,
    closed_at_unix: "1760000000",
    latest_ledger: 124,
    source: "stellar-rpc"
  }
};

const requested = [];
const client = new StealthBridgeClient({
  apiBaseUrl: "https://api.example",
  network: "testnet",
  fetchImpl: async (url, options) => {
    const path = new URL(url).pathname;
    requested.push([path, options.method]);
    const body = responses[path];
    return body
      ? new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
      : new Response("", { status: 404 });
  }
});

assert.equal((await client.health()).status, "ok");
assert.equal((await client.network()).network, "testnet");
assert.equal((await client.readiness()).payments, "disabled");
assert.equal((await client.transaction(hash)).status, "SUCCESS");
assert.deepEqual(requested.map(([path]) => path), Object.keys(responses));
assert.equal(new ApiError(503, "/health").status, 503);

const browserCalls = [];
const browserClient = createBrowserBridgeClient({
  fetchImpl: async (url, options) => {
    browserCalls.push([url, options.method]);
    return new Response(JSON.stringify(responses["/health"]), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }
});
assert.ok(browserClient instanceof StealthBridgeClient);
assert.equal((await browserClient.health()).status, "ok");
assert.deepEqual(browserCalls, [["/api/bridge/health", "GET"]]);
assert.equal("send" in browserClient, false);
assert.equal("sign" in browserClient, false);

assert.match(SDK_VERSION, /^0\.[0-9]+(\.[0-9]+)?(-[0-9A-Za-z.-]+)?$/);

assert.deepEqual(Object.keys(await import("@stealthbridge/sdk")).sort(), [
  "ASSIGNABLE_ROLES",
  "AmountError",
  "ApiError",
  "AssetAmount",
  "BUSINESS_CONFIDENTIAL_TOKEN",
  "LINK_TOKEN",
  "OZ_SMART_ACCOUNTS_TESTNET",
  "PERSONAL_SHIELDED_POOL",
  "PrivacyRailUnavailableError",
  "SDK_VERSION",
  "StealthBridgeClient",
  "amendBusinessApplication",
  "assertAsset",
  "assertRailEnabled",
  "canonicalMuxedAccountAddress",
  "canonicalMuxedContractAddress",
  "canonicalStellarAccountAddress",
  "changeTeam",
  "createBridgeClient",
  "createBrowserBridgeClient",
  "createBusinessApplication",
  "createSameOriginBridgeClient",
  "currentClassicRecipient",
  "currentRecipientContract",
  "disclosureFor",
  "encodeContractAddress",
  "isContractAddress",
  "listAccountBeneficiaries",
  "listBusinessApplications",
  "loadTeamInvitations",
  "mayChange",
  "parseStellarAddress",
  "passkeyDeploySalt",
  "passkeyKeyData",
  "personalPool",
  "predictPasskeyWallet",
  "railEnabled",
  "readAccountDirectory",
  "readCustomerProfile",
  "readOrganizationTeam",
  "removeAccountBeneficiary",
  "saveAccountBeneficiary",
  "saveCustomerPreferences",
  "strkeyPayload",
  "submitTeamInviteAction",
  "validAccountDirectory",
  "validAccountProfileEnvelope",
  "validBeneficiaryDirectory",
  "validBeneficiaryLabel",
  "validBeneficiaryRecord",
  "validBusinessApplicationName",
  "validBusinessOnboarding",
  "validClassicRecipientPresence",
  "validCreatedLink",
  "validDependencyDiagnostics",
  "validFeatureReadiness",
  "validJoinedByLink",
  "validOrganizationTeamSnapshot",
  "validProfilePreferences",
  "validRecipientPresence",
  "validRelayResponse",
  "validRelaySubmission",
  "validTeamChange",
  "validTeamChangeResult",
  "validTeamInvitationDirectory",
  "validTeamInviteAction",
  "validUpsertBeneficiaryInput",
  "walletAddressFromSalt",
  "withdrawBusinessApplication"
]);

assert.equal(canonicalStellarAccountAddress("GAAACAQDAQCQMBYIBEFAWDANBYHRAEISCMKBKFQXDAMRUGY4DUPB7JZX")?.startsWith("G"), true);
assert.doesNotThrow(() => assertRailEnabled("personal-shielded-pool", "testnet"));
assert.throws(() => assertRailEnabled("personal-shielded-pool", "mainnet"));
console.log("Node ESM consumer imported and exercised all read-only methods");
