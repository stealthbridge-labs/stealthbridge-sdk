<div align="center">

<img src="assets/stealthbridge-logo.svg" alt="StealthBridge" width="520" />

# StealthBridge SDK

**TypeScript for private cross-border stablecoin payments on Stellar: the same code path the StealthBridge app uses, for developers and fintechs.**

[Architecture](ARCHITECTURE.md) · [Privacy model](PRIVACY-MODEL.md) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Backend OpenAPI](specs/backend-openapi.v0.3.yaml)

![TypeScript ESM](https://img.shields.io/badge/TypeScript-ESM-0f1c24)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-0d7867)
![Network: Stellar Testnet](https://img.shields.io/badge/network-Stellar%20Testnet-0d7867)
![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-0f1c24)

</div>

---

## Contents

- [What this is](#what-this-is)
- [Status and versions](#status-and-versions)
- [Install](#install)
- [Quick start](#quick-start)
- [Privacy rails](#privacy-rails)
- [Read-only API client](#read-only-api-client)
- [Addresses and amounts](#addresses-and-amounts)
- [Signed-in account clients](#signed-in-account-clients)
- [Passkey accounts (Phase 1b)](#passkey-accounts-phase-1b)
- [Errors](#errors)
- [What is coming in Phase 1](#what-is-coming-in-phase-1)
- [Security and privacy rules](#security-and-privacy-rules)
- [Development](#development)
- [Contributing, security, license](#contributing-security-license)

---

## What this is

StealthBridge is open-source financial infrastructure on Stellar being built for privacy-preserving cross-border stablecoin payments for individuals, businesses and fintech providers. This SDK is the shared TypeScript integration layer for Stellar wallet signing, client-side shielded-payment operations and typed StealthBridge API access. Its capabilities are limited to the current package implementation and the release/network gates; the complete financial journey must not be inferred from a type or exported method alone.

The SDK owns everything that must happen on the user's device:
- **Wallet signing:** one signer interface over any Stellar wallet.
- **Shielded key management.**
- **Proof generation:** through the pinned upstream client of [Stellar Private Payments](https://github.com/NethermindEth/stellar-private-payments).
- **Note scanning.**
- **Typed, validated clients** for the StealthBridge backend.

Keys, notes, witnesses and proofs never leave the device through this package.

## Status and versions

| Version | Status |
| --- | --- |
| `0.4.0-next.0` (this branch) | **Not published.** Breaking prerelease after the confidential-payments reset. Prereleases go to npm under the `next` dist-tag; the owner publishes. |
| `0.3.0` (npm `latest`) | Published before the reset. Contains the removed public-payment and corridor APIs; do not build new work on it. |

| Capability | Status |
| --- | --- |
| Privacy-rail data, Testnet/mainnet gate, disclosure model | **Available** |
| Read-only backend client (readiness, features, network, recipients, transactions) | **Available** |
| Address and amount helpers | **Available** |
| Signed-in account clients (through the app's BFF) | **Available** |
| OpenZeppelin passkey-account helpers | **Available**, used from Phase 1b |
| Wallet signer interface, shielded keys, shield / send / scan / withdraw | **Being built (Phase 1)** |

Everything targets **Stellar Testnet with test assets**. Mainnet is refused.

## Install

```bash
npm install @stealthbridge/sdk@next   # after the 0.4 prerelease is published
```

Requirements: Node 22+ or a modern browser. ESM only (`import`, no `require`). No runtime dependencies.

## Quick start

```ts
import {
  StealthBridgeClient,
  assertRailEnabled,
  railEnabled,
  disclosureFor,
  PERSONAL_SHIELDED_POOL,
} from "@stealthbridge/sdk";

// 1. Is the private rail allowed here? Testnet yes, mainnet no.
assertRailEnabled("personal-shielded-pool", "testnet");      // ok
railEnabled("personal-shielded-pool", "mainnet");             // false

// 2. Which pool? EURC is the default; ids, tokens and code hashes come from the canonical lock.
const eurc = PERSONAL_SHIELDED_POOL.pools.find((p) => p.asset.startsWith("EURC") && p.globalViewKey === "off");

// 3. What will the user's receipt say is private and public?
const send = disclosureFor("personal-shielded-pool", "shielded-transfer");
// send.fields → { sender: "public", recipient: "hidden", amount: "hidden", time: "public", feePayer: "public", … }

// 4. Ask the backend what this deployment can run, and confirm a transaction from the chain.
const api = new StealthBridgeClient({ apiBaseUrl: "https://stealthbridge-backend.vercel.app", network: "testnet" });
const { features } = await api.featureReadiness();            // features.private_payments === "testnet"
const tx = await api.transaction("…64 hex…");                 // { status: "SUCCESS" | "FAILED", ledger, … }
```

## Privacy rails

Two rails, typed separately because they hide different things. Values mirror the canonical lock in [`stealthbridge-contracts`](https://github.com/stealthbridge-labs/stealthbridge-contracts/blob/main/integrations/privacy-dependency-lock.v2.json); CI fails if they drift.

| Export | What it is |
| --- | --- |
| `PERSONAL_SHIELDED_POOL` | Stellar Private Payments at `95f1e45` (cli-v0.5.0): pinned Testnet pools (XLM and EURC, with and without a global view key), token contracts, WASM hashes, authorisation tree for smart accounts, `release: { testnet: "enabled-test-assets", mainnet: "NO_GO" }`, blockers, disclosure model |
| `BUSINESS_CONFIDENTIAL_TOKEN` | OpenZeppelin Confidential Token v0.8.0: `release: { testnet: "not-built", mainnet: "NO_GO" }` |
| `railEnabled(rail, network)` | `true` only if the lock allows that rail on that network |
| `assertRailEnabled(rail, network)` | Throws `PrivacyRailUnavailableError` otherwise; there is no override, and the network is required |
| `personalPool(id)` | A pinned pool by contract id, or `null` (superseded pools are not offered) |
| `disclosureFor(rail, operation)` | Field-by-field visibility for `deposit`, `shielded-transfer`, `withdrawal` (and the Business rail's operations) |

What a private payment reveals:

| Operation | Public | Hidden |
| --- | --- | --- |
| `deposit` | Depositor, amount, time, fee payer, pool | Note owner |
| `shielded-transfer` | **Sender (the submitting address, in Phase 1)**, time, fee payer, pool | Recipient, amount |
| `withdrawal` | Recipient, amount, time, fee payer | Which note paid for it |

## Read-only API client

```ts
import { StealthBridgeClient, createBrowserBridgeClient } from "@stealthbridge/sdk";

const api = new StealthBridgeClient({
  apiBaseUrl: "https://stealthbridge-backend.vercel.app",   // or "/api/bridge" for a same-origin proxy
  network: "testnet",                                       // the only accepted value
  timeoutMs: 10_000,                                        // 100–60000
  maxRetries: 0,                                            // opt-in retries for 429/502/503 GETs, max 2 per call
});
```

| Method | Backend route | Returns |
| --- | --- | --- |
| `health()` | `GET /health` | `{ service, status }` |
| `readiness()` | `GET /ready` | `{ status, stellar_rpc, database, payments: "disabled" }`; `database` is `connected`, `schema-behind`, `unavailable` or `not-configured` |
| `dependencyDiagnostics()` | `GET /v1/diagnostics` | Fresh dependency report |
| `featureReadiness()` | `GET /v1/diagnostics/features` | `{ account_beneficiaries, relay, private_payments: "testnet" \| "unavailable" }` |
| `network()` / `liveNetwork({ maxAgeSeconds })` | `GET /v1/network` | Latest Testnet ledger; `liveNetwork` rejects a stale or future-dated ledger |
| `classicRecipientPresence(address)` | `GET /v1/wallet/classic-recipient/{address}` | Whether a `G…`/`M…` account exists (never ownership) |
| `recipientPresence(address)` | `GET /v1/wallet/recipient/{address}` | Whether a `C…`/`W…` contract is live (never authority) |
| `transaction(hash)` | `GET /v1/transactions/{hash}` | Status from Stellar RPC, the only source for "confirmed" |

Every response is size-limited (64 KB), content-type checked and validated against an exact shape before it is returned. A body that claims more than the server can know (for example `ready` with a schema behind, or a mainnet network) is rejected as `ApiError(502)`. All calls accept `{ signal, retries }`. The client has no method that signs, proves or submits.

`createBrowserBridgeClient({ basePath })` builds the same client against a same-origin proxy so endpoints and credentials stay server-side.

## Addresses and amounts

```ts
import { parseStellarAddress, strkeyPayload, isContractAddress, AssetAmount } from "@stealthbridge/sdk";

parseStellarAddress("MC3Y…GDYO");
// { address, kind: "muxed-classic", baseAddress: "GC3Y…X5TN", muxedId: "1" }

isContractAddress("CDS6…7JOB");           // true: checksummed, canonical C… address
strkeyPayload("GAAA…7JZX");               // { kind: "G", bytes: Uint8Array(32) } or null

const eurcAsset = { network: "testnet", kind: "soroban-token", identifier: "CCUUDM43…MCGZ", decimals: 7 } as const;
AssetAmount.parse(eurcAsset, "12.50").format();   // "12.5"
```

- StrKey helpers accept `G`, `M`, `C` and CAP-84 `W` addresses, verify checksums and reject non-canonical trailing bits.
- `AssetAmount` does exact `bigint` arithmetic scoped to one asset, so values in different assets can't be added by accident.

## Signed-in account clients

For the StealthBridge app, these call its BFF (`/api/account/*`), which signs each request for the signed-in account. They validate every response strictly and never use browser storage.

| Area | Functions |
| --- | --- |
| Profile | `readCustomerProfile`, `saveCustomerPreferences`, `validProfilePreferences` |
| Organisations | `readAccountDirectory`, `readOrganizationTeam` |
| Business registration | `listBusinessApplications`, `createBusinessApplication`, `amendBusinessApplication`, `withdrawBusinessApplication` |
| Invitations | `loadTeamInvitations`, `submitTeamInviteAction` |
| Saved recipients | `listAccountBeneficiaries`, `saveAccountBeneficiary`, `removeAccountBeneficiary` |

Fintech API credentials and webhooks get their own client in Phase 3.

## Passkey accounts (Phase 1b)

Helpers for OpenZeppelin `stellar-accounts` v0.8.0 accounts on Testnet:

- `OZ_SMART_ACCOUNTS_TESTNET`: the pinned account WASM hash and size, WebAuthn and Ed25519 verifiers, policies, shared deployer, auth-digest scheme and relay path.
- `passkeyKeyData(publicKey, credentialId)`, `passkeyDeploySalt(credentialId)`.
- `predictPasskeyWallet(credentialId)` and `walletAddressFromSalt(salt)`: compute the account address before deployment.
- `validRelaySubmission`, `validRelayResponse`: the request and response of the backend's scoped fee relay.

A passkey account's address is public and hides nothing by itself. Shielded keys for passkey users come from a separate design (a WebAuthn PRF-derived key), being specified before any build.

## Errors

| Error | When |
| --- | --- |
| `ApiError(status, path, code, traceId)` | Non-2xx, malformed, oversized or contradictory backend response (`502`), stale ledger (`503`, `STALE_LEDGER`) |
| `PrivacyRailUnavailableError` (`rail`, `network`, `blockers`) | `assertRailEnabled` on a network the lock doesn't allow |
| `AmountError` | Invalid, out-of-range or mixed-asset amounts |
| `TypeError` / `RangeError` | Invalid input before any request: malformed address or hash, bad option values |

Backend error codes are stable and append-only.

## What is coming in Phase 1

- **Signer interface** `{ signTransaction, signAuthEntry, signMessage }` over [Stellar Wallets Kit](https://stellarwalletskit.dev) with every module (Freighter, xBull, LOBSTR, Albedo, Rabet, Hana, HOT, Klever, OneKey, Bitget, Ledger, Trezor, WalletConnect).
- **Capability check at connect time:**
  - Wallets that support SEP-53 `signMessage` derive shielded keys the upstream way. The same account derives the same keys in any compliant wallet, tested with fixed vectors.
  - Wallets that don't get a device-held key with an encrypted backup, and the user is told what works with their wallet.
- **`@stealthbridge/sdk/private`**: a browser entry around the pinned `stellar-private-payments@0.5.0` client (optional peer dependency, with `@creit-tech/stellar-wallets-kit@2.8.0` from JSR: add `@jsr:registry=https://npm.jsr.io` to `.npmrc`).
  - `shield`, `send`, `scan`, `withdraw`;
  - typed refusals (`DEPOSIT_BELOW_MINIMUM`, `INSUFFICIENT_BALANCE`, `TRUSTLINE_MISSING`, …);
  - proof-progress events.
- **Proving measured first** on desktop Chrome and a mid-range Android phone, before the app builds UI on it.

See [ARCHITECTURE.md](ARCHITECTURE.md) and [ROADMAP.md](ROADMAP.md).

## Security and privacy rules

- Secrets, shielded keys, notes, witnesses and proofs are created and kept on the device. No SDK call sends them to a server.
- Mainnet is refused until the canonical lock records GO; there is no override.
- A private send never falls back to a public payment.
- "Sent" and "confirmed" come from observed chain state (`transaction()`), never from a client assertion.
- No server-only code in browser exports; the package is tested in a Next.js Client Component.

## Development

```bash
git clone https://github.com/stealthbridge-labs/stealthbridge-sdk
cd stealthbridge-sdk
npm ci --ignore-scripts
npm run verify   # version check, generated API types, typecheck, build, 98 tests
PRIVACY_LOCK_FILE=../stealthbridge-contracts/integrations/privacy-dependency-lock.v2.json node scripts/check-privacy-lock.mjs
```

| Script | Does |
| --- | --- |
| `npm run build` | `tsc` to `dist/` |
| `npm test` | Build, then node tests |
| `npm run test:package` | Packs the tarball and installs it into isolated Node, TypeScript and Next.js consumers (server and client components) with size budgets |
| `npm run generate:api-types` / `check:api-types` | Regenerate / verify `src/generated/api-wire.ts` from `specs/backend-openapi.v0.3.yaml` (a byte-for-byte mirror of the backend's `api/openapi.yaml`) |
| `node scripts/check-privacy-lock.mjs` | Compare pools, code hashes and per-network release with the contracts lock (CI reads it from GitHub) |

Layout: `src/` (modules listed in [ARCHITECTURE.md](ARCHITECTURE.md)), `tests/` (node tests and consumer fixtures), `specs/` (pinned OpenAPI), `scripts/`.

## Contributing, security, license

- [CONTRIBUTING.md](CONTRIBUTING.md): checks and rules.
- [SECURITY.md](SECURITY.md): report vulnerabilities privately through GitHub security advisories.
- [Code of Conduct](CODE_OF_CONDUCT.md).
- [Apache-2.0 license](LICENSE).

Related: [Frontend](https://github.com/stealthbridge-labs/stealthbridge-frontend) · [Backend](https://github.com/stealthbridge-labs/stealthbridge-backend) · [Contracts](https://github.com/stealthbridge-labs/stealthbridge-contracts) · [Organisation](https://github.com/stealthbridge-labs)
