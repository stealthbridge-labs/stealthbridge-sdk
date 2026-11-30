<div align="center"><img src="assets/stealthbridge-logo.svg" alt="StealthBridge" width="560" /></div>

# StealthBridge SDK

StealthBridge is open-source financial infrastructure on Stellar for private cross-border stablecoin payments. People and businesses send USDC and EURC without exposing who paid whom or how much on the public ledger, using zero-knowledge proofs and passkey smart accounts. Developers and fintechs integrate the same payments through this TypeScript SDK.

Status: **Stellar Testnet only, test assets.** `0.4.0-next.0` is a breaking prerelease and is not published yet. The shielded-payment client (shield, send, scan, withdraw) is being built in Phase 1; see the [roadmap](ROADMAP.md) and the [privacy model](PRIVACY-MODEL.md).

## Install

```bash
npm install @stealthbridge/sdk@next   # once the owner publishes the prerelease
```

## What it has today

```ts
import {
  StealthBridgeClient, assertRailEnabled, railEnabled, disclosureFor, PERSONAL_SHIELDED_POOL,
} from "@stealthbridge/sdk";

// The Personal shielded-pool rail runs on Testnet with test assets; mainnet is refused.
assertRailEnabled("personal-shielded-pool", "testnet");   // ok
railEnabled("personal-shielded-pool", "mainnet");          // false

// What each step hides and reveals, for receipts and copy.
disclosureFor("personal-shielded-pool", "shielded-transfer");
// { fields: { sender: "public", recipient: "hidden", amount: "hidden", ... } }

// Read-only API client: readiness, feature readiness, network, recipient checks, transactions.
const api = new StealthBridgeClient({ apiBaseUrl: "https://stealthbridge-backend.vercel.app", network: "testnet" });
const features = await api.featureReadiness();   // { private_payments: "testnet", relay, account_beneficiaries }
const tx = await api.transaction(hash);           // status from Stellar RPC, the only source for "confirmed"
```

Also: exact asset amounts (`AssetAmount`), StrKey helpers for `G`/`M`/`C`/`W` addresses, signed-in account clients (profile, organisations, team, invitations, saved recipients) and OpenZeppelin passkey-account helpers (`predictPasskeyWallet`, relay request validators).

The SDK has no runtime dependencies today. Secrets, shielded keys, notes, witnesses and proofs will stay on the device; nothing here sends them to a server.

## Check

```bash
npm ci --ignore-scripts
npm run verify   # version, generated API types, typecheck, tests incl. packed-package consumers
```

`specs/backend-openapi.v0.3.yaml` mirrors the backend's `api/openapi.yaml`; `npm run generate:api-types` regenerates `src/generated/api-wire.ts` from it.

[Architecture](ARCHITECTURE.md) · [Privacy model](PRIVACY-MODEL.md) · [Roadmap](ROADMAP.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · MIT [license](LICENSE)
