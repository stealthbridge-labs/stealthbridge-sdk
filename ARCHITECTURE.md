# Architecture

A dependency-free TypeScript ESM package (`src/`, built to `dist/`), tested in Node, an isolated TypeScript consumer and a Next.js App Router consumer installed from the packed tarball.

## Modules

| Module | Purpose |
| --- | --- |
| `client.ts` | Read-only backend client: bounded JSON, strict validators, opt-in retries for idempotent GETs, abort support. Never signs, proves or submits. |
| `privacy-rails-v2.ts` | The two rails as typed data mirrored from the canonical lock: pinned pools, per-network release, blockers, disclosure model; `assertRailEnabled(rail, network)` |
| `feature-readiness.ts`, `dependency-diagnostics.ts` | Strict readers for the backend's readiness reports |
| `wallet.ts`, `amount.ts` | StrKey parsing (G, M, C, W), checksums; exact asset arithmetic |
| `recipient-presence.ts`, `classic-recipient-presence.ts` | Existence checks for recipients (never ownership) |
| `account-*.ts`, `business-onboarding.ts`, `organization-team.ts`, `team-invites.ts` | Signed-in account clients through the app's BFF |
| `oz-smart-accounts.ts` | OpenZeppelin `stellar-accounts` v0.8.0 passkey helpers and relay validators (Phase 1b) |
| `generated/api-wire.ts` | Types generated from the mirrored OpenAPI |

## Phase 1 additions

- **Signer interface** (`signTransaction`, `signAuthEntry`, `signMessage`) over Stellar Wallets Kit with every module, plus a capability check: SEP-53 `signMessage` derives shielded keys the upstream way; wallets without it get a device-held key with an encrypted backup.
- **`@stealthbridge/sdk/private`**: a browser entry wrapping the pinned upstream client `stellar-private-payments@0.5.0` (optional peer dependency, integrity and SLSA provenance recorded in the contracts lock): wallets through Stellar Wallets Kit 2.8.0, shielded keys from a SEP-53 signature or a device-held key, shield, send, scan, withdraw, receipts, encrypted key backup, typed errors and proof progress events. Same code path for the app and for fintechs.

Proving, keys and notes live on the device. The backend is only for accounts, organisations, recipient checks, transaction status and the event archive.
