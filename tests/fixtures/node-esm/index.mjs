import assert from "node:assert/strict";
import { ApiError, StealthBridgeClient, createBrowserBridgeClient, createSameOriginBridgeClient, createBridgeClient, SDK_VERSION, AssetAmount, AmountError, assertAsset, ManifestError, parseDeploymentManifest, getVerifiedContract, canTransitionSettlement, canonicalStellarAccountAddress, assertSettlementTransition, isSettlementState, isTerminalSettlementState, allowedSettlementTransitions, SettlementTransitionError } from "@stealthbridge/sdk";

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
  "/v1/capabilities": {
    payments_enabled: false,
    confidential_token_verified: false,
    private_payments_verified: false,
    fiat_payouts_enabled: false
  },
  "/v1/corridors": [],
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
assert.equal((await client.capabilities()).payments_enabled, false);
assert.deepEqual(await client.corridors(), []);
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
  "AmountError",
  "ApiError",
  "AssetAmount",
  "BUSINESS_CONFIDENTIAL_TOKEN",
  "BusinessReviewError",
  "DEFAULT_PLATFORM_FEE_BPS",
  "MAX_PLATFORM_FEE_BPS",
  "ManifestError",
  "OZ_SMART_ACCOUNTS_TESTNET",
  "PAYMENT_ERROR_CODES",
  "PERSONAL_SHIELDED_POOL",
  "PRIVATE_DRAFT_LIMIT",
  "PaymentInstructionError",
  "PlatformFeeError",
  "PrivacyRailUnavailableError",
  "ProductCapabilityError",
  "SDK_VERSION",
  "SettlementLifecycleError",
  "SettlementTransitionError",
  "StealthBridgeClient",
  "TESTNET_CONTRACTS",
  "TESTNET_NETWORK_PASSPHRASE",
  "activePublicContractAtAddress",
  "advanceSettlementLifecycle",
  "allowedSettlementLifecycleTransitions",
  "allowedSettlementTransitions",
  "amendBusinessApplication",
  "appendPublicEvidence",
  "assertActivityFilters",
  "assertAsset",
  "assertBusinessRouteIds",
  "assertModuleAvailable",
  "assertRailEnabled",
  "assertSettlementTransition",
  "assessBusinessBatch",
  "assessBusinessReview",
  "assessDeveloperReadiness",
  "assessGovernanceObservations",
  "assessPrivacyRailReadiness",
  "assessPublicObservations",
  "assessRegistryUpgrade",
  "awaitsExternalDeliveryEvidence",
  "base64url",
  "base64urlBytes",
  "canTransitionSettlement",
  "canTransitionSettlementLifecycle",
  "cancelPaymentInstruction",
  "canonicalBusinessEnvelope",
  "canonicalCustomerAuthorizationDigest",
  "canonicalMuxedAccountAddress",
  "canonicalMuxedContractAddress",
  "canonicalPrivateReviewDraft",
  "canonicalSettlementIntentDigest",
  "canonicalStellarAccountAddress",
  "classifyPublicStellarAddress",
  "createBridgeClient",
  "createBrowserBridgeClient",
  "createBusinessApplication",
  "createPrivateReviewReceipt",
  "createSameOriginBridgeClient",
  "createSettlementLifecycle",
  "currentClassicRecipient",
  "currentRecipientContract",
  "decryptCustomerDraft",
  "describePrivacyRailArchitecture",
  "digestBusinessEnvelope",
  "digestPrivateReviewDraft",
  "disclosureFor",
  "encodeContractAddress",
  "encryptCustomerDraft",
  "fingerprintInstructionRoute",
  "getVerifiedContract",
  "isActivityCursor",
  "isContractStrKey",
  "isPaymentErrorCode",
  "isSettlementState",
  "isTerminalSettlementState",
  "listAccountBeneficiaries",
  "listAvailableModules",
  "listBusinessApplications",
  "listPaymentInstructions",
  "listSettlementLifecycles",
  "loadTeamInvitations",
  "matchingCorridorBatches",
  "newIdempotencyKey",
  "p256PointFromSpki",
  "parseBusinessBatchCsv",
  "parseDeploymentManifest",
  "parseSettlementNotification",
  "parseStellarAddress",
  "passkeyDeploySalt",
  "passkeyKeyData",
  "personalPool",
  "predictPasskeyWallet",
  "preparePrivateTransfer",
  "prepareRequest",
  "publicEvidenceReceipt",
  "quotePlatformFee",
  "railEnabled",
  "readAccountDirectory",
  "readBusinessReviewStatus",
  "readCustomerProfile",
  "readIntegrationSnapshot",
  "readOrganizationTeam",
  "reencryptCustomerDraft",
  "removeAccountBeneficiary",
  "sacContractId",
  "saveAccountBeneficiary",
  "saveCustomerPreferences",
  "savePaymentInstruction",
  "strkeyPayload",
  "submitTeamInviteAction",
  "validAccountDirectory",
  "validAccountProfileEnvelope",
  "validBeneficiaryDirectory",
  "validBeneficiaryLabel",
  "validBeneficiaryRecord",
  "validBusinessApplicationName",
  "validBusinessOnboarding",
  "validBusinessReviewStatus",
  "validClassicRecipientPresence",
  "validContractObservation",
  "validCorridorBatch",
  "validCorridorBatchPreflight",
  "validCorridorPreflight",
  "validCustomerDraft",
  "validDependencyDiagnostics",
  "validDeployRequest",
  "validDeploymentDirectory",
  "validEncryptedCustomerDraft",
  "validEncryptedDraftDirectory",
  "validFeatureReadiness",
  "validGovernanceAdministrator",
  "validGovernanceCode",
  "validGovernanceRelease",
  "validGovernanceSnapshot",
  "validIdempotencyKey",
  "validObserverSchema",
  "validOrganizationTeamSnapshot",
  "validPaymentDirectory",
  "validPaymentInstructionDirectory",
  "validPaymentInstructionInput",
  "validPaymentReplay",
  "validPlatformCatalog",
  "validPreparedPayment",
  "validProfilePreferences",
  "validRecipientPresence",
  "validRelayResponse",
  "validRelaySubmission",
  "validSettlementLifecycleDirectory",
  "validSmartAccountKitSnapshot",
  "validSmartAccountLabel",
  "validTeamInvitationDirectory",
  "validTeamInviteAction",
  "validUpsertBeneficiaryInput",
  "validateActivityPage",
  "verifyPreparedPayment",
  "verifyPrivateReviewReceipt",
  "walletAddressFromSalt",
  "withdrawBusinessApplication",
]);

assert.equal(canonicalStellarAccountAddress("GAAACAQDAQCQMBYIBEFAWDANBYHRAEISCMKBKFQXDAMRUGY4DUPB7JZX")?.startsWith("G"), true);
console.log("Node ESM consumer imported and exercised all read-only methods");
