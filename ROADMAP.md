# StealthBridge SDK roadmap

## Product purpose

StealthBridge is open-source financial infrastructure on Stellar for private cross-border stablecoin payments for individuals, businesses and payment providers. The TypeScript SDK is the shared client-side and integration interface used by the web application and, as provider APIs mature, external fintech developers.

The SDK must expose real capabilities with strong types and fail-closed validation. It must not claim that a wallet, smart account, encrypted storage or a successful API response alone provides payment confidentiality or settlement finality.

The shared plan is in the [organization roadmap](https://github.com/stealthbridge-labs/.github/blob/main/ROADMAP.md). This file describes the SDK's contribution.

## SDK responsibilities

- Provide a consistent signer interface over supported Stellar wallets and detect signing capabilities at runtime.
- Keep shielded spending/viewing keys, notes and proof material on the user's device.
- Integrate the pinned upstream Stellar Private Payments client for private-payment operations.
- Provide note scanning/receiving and clear typed failures/progress reporting.
- Provide strongly typed, runtime-validated clients for authenticated StealthBridge backend services.
- Keep API models, privacy capabilities, errors and contract pins consistent with backend OpenAPI and the contracts privacy lock.
- Offer browser-safe entry points and explicit server/browser boundaries.

The SDK does not own account identity, organization membership, database persistence, provider API secret storage, server-side webhook delivery or customer UI. It must never export server credentials or server-only code in a browser entry.

## Delivery roadmap

### Phase 0 — Align the package with the upstream private-payment direction

- Remove or retire off-product public-payment, custom smart-account, settlement and legacy APIs that do not belong to the approved privacy product path.
- Keep Mainnet refusal strict while allowing the Testnet test-asset flow only when the canonical privacy lock authorizes it.
- Mirror the contracts repository's canonical privacy lock and fail CI on drift.
- Establish package integrity, supported runtime, browser/server export boundaries and reproducible release checks.

### Phase 1 — Personal private payments on Stellar Testnet

- Provide one signer interface over Stellar Wallets Kit for transaction signing, auth-entry signing and message signing where supported.
- Detect SEP-53 `signMessage` capability rather than assuming every wallet implements it.
- Derive shielded keys consistently for compatible wallets; provide a reviewed device-held fallback and backup strategy for wallets without the required capability.
- Integrate the pinned `stellar-private-payments` client through a browser-safe `@stealthbridge/sdk/private` entry.
- Expose the real shield, private-send, scan/receive and withdraw operations with typed errors and progress events.
- Keep proof generation and private key/note handling on the user's device.
- Add fixed-vector tests proving compatible wallets derive consistent keys, wallet capability tests and local-network E2E tests against the pinned upstream client.
- Clearly represent what remains public: deposit/withdrawal facts and the submitting address, time, fee payer and pool for the first release.

### Phase 1b — Seedless onboarding

- Integrate the reviewed OpenZeppelin `stellar-accounts` passkey account helpers for account creation, address prediction and supported authorisation entries.
- Keep passkey account authorization separate from shielded-key derivation and recovery.
- Never represent the smart-account address as private or use a smart account as a replacement for the shielded pool.
- Keep the backend relay contract narrowly typed and validated; the SDK must not embed or expose relay secrets.

### After Phase 1 — Reduce sender linkability

- Support a fresh sender only after its funding and linkage model has been evaluated and verified.
- Make its capability explicit in the API types and privacy disclosures; do not silently change which account submits a transaction.

### Phase 2 — Business payments

- Add typed organization, role, approval, batch and reconciliation interfaces only as the backend implements them.
- Model maker-checker decisions as persisted server-authoritative states; the SDK must not locally grant payment permission.
- Support selective auditor disclosure only with an explicit, typed, narrowly scoped authorization flow.
- Keep business payment methods disabled or unavailable where backend routes or privacy guarantees are not ready.

### Phase 3 — Provider and fintech integration

- Provide a typed provider API client for authenticated payment requests, status, idempotency and pagination.
- Provide typed webhook configuration and delivery-event models where the backend exposes them; signature verification helpers must be suitable for the environment in which they run and must not expose server secrets in browser bundles.
- Keep OpenAPI-generated types, runtime validators, examples and versioned API behavior synchronized with the backend.
- Maintain stable, append-only error codes and document retryable versus non-retryable failures.

### Phase 4 — Cash-out

- SEP-24 works on Testnet with Stellar's test anchor (`@stealthbridge/sdk/anchor`). Other anchors and SEP-31 wait for an agreed provider and the owner's review of [docs/anchors.md](docs/anchors.md).
- Distinguish Stellar withdrawal confirmation from fiat payout completion.
- Document what regulated partners learn and what the SDK cannot verify on a user's behalf.

### Phase 5 — Mainnet readiness

- Keep Mainnet operations refused until the canonical privacy lock and owner release decision authorize them.
- Require independent audit, acceptable trusted setup, production assets/pools, operational controls and documented compliance requirements before changing capability types or defaults.

## Compatibility and versioning

The contracts privacy lock is the source of truth for upstream contract versions, hashes, network gates and privacy capabilities. Backend OpenAPI is the source of truth for HTTP wire models. Generated SDK types and runtime validators must be checked against those sources; the frontend and external integrations consume the stable SDK contract rather than private internal modules.

Use semantic versioning. Breaking changes to exported types, methods, error codes or wire models require an explicit versioning decision, migration notes and consumer compatibility tests. Prereleases use the `next` dist-tag; publishing is controlled by the repository release workflow and maintainer approval rules.

## Definition of done

An SDK capability is complete only when its behavior exists in the upstream dependency or backend, its types match the actual contract, inputs and responses are validated, browser/server boundaries are tested, errors and cancellation/retry behavior are documented, and integration tests cover real local flows or verified external responses. A typed method or README example is not proof that a payment operation is enabled.
