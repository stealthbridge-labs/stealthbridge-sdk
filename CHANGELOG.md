# Changelog

Notable user-visible SDK changes are recorded here. Versions follow [Semantic Versioning](https://semver.org/) once release publication is authorized.

## Unreleased

Not published. Publishing to npm needs owner approval.

### Added

- `validFeatureReadiness` and `StealthBridgeClient.featureReadiness()`: strict reader for the backend's
  `GET /v1/diagnostics/features`. It reports per feature whether this deployment can actually run it: the payment
  lifecycle (idempotency and outbox), saved recipients and maker-checker business payments, from schema evidence. `private_payments` accepts only
  `"unavailable"`.
- `validIdempotencyKey`, `newIdempotencyKey`, `prepareRequest`: build passkey-payment prepare bodies with a
  client-chosen idempotency key, matching the backend's 16-64 URL-safe character rule.
- `validPaymentReplay`: validate the HTTP 200 `replayed: true` response for a repeated key. Only a `prepared` replay
  carries signing material; a `confirmed` replay must name its transaction and ledger.
- `PAYMENT_ERROR_CODES`, `isPaymentErrorCode`: the backend's stable, append-only payment error codes.

## 0.3.0 (2026-11-24)

First release intended for public npm publication.

### Added

- `validDeployRequest`, `validDeploymentDirectory`, `validSmartAccountLabel`: canonical contracts for
  `/v1/account/smart-accounts/deployments` (relayed passkey smart-account creation on Stellar Testnet). A deployment
  is only valid as `deployed` when it carries the ledger in which the backend observed it.
- `p256PointFromSpki`, `base64url`: extract the uncompressed P-256 public key from a WebAuthn `getPublicKey()` SPKI
  with a strict prefix check (non-P-256 keys are rejected).
- `TESTNET_CONTRACTS`, `TESTNET_NETWORK_PASSPHRASE`: verified 2026-11-24 Testnet contract ids (smart-account factory,
  governance gate, settlement adapter, registries, fee vault, paused privacy verifier).
- `SettlementLifecycleError` explains HTTP 422 (chain evidence did not match the settlement intent).
- npm metadata (`repository`, `homepage`, `bugs`, `keywords`), `publishConfig` with provenance, and a tag-driven
  release workflow.

- **Passkey payments:** `validPreparedPayment`, `validPaymentDirectory` and `verifyPreparedPayment`. The last one
  rebuilds the exact Soroban authorization invocation (`asset.transfer(account, destination, amount)`) from the
  customer's own inputs, checks the network id and expiry against the server-provided preimage, and recomputes the
  WebAuthn challenge, so a wallet never signs a payment the customer did not review. Byte parity with the Rust backend
  is enforced by a shared fixture.
- `sacContractId`, `strkeyPayload`, `base64urlBytes`: dependency-free helpers (WebCrypto only).

### Changed

- The package is no longer `private`.

## Unreleased (pre-0.3.0 history)

### Added

- Tarball integrity, Node.js 22 ESM, TypeScript declaration, browser bundle safety, and tree-shaking checks using isolated consumers.
- A pinned Next.js 16.4 App Router production-build fixture covering SDK imports from Server and Client Components.
- Documented root exports, runtime compatibility, consumer errors, size budgets, and the release workflow.

### Changed

- Declared the ESM `import` export condition and side-effect-free package modules for bundlers.

No npm publication or production-readiness claim is associated with these changes.
