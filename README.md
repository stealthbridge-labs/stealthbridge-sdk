<div align="center">

<img src="https://raw.githubusercontent.com/stealthbridge-labs/stealthbridge-sdk/main/assets/stealthbridge-logo.svg" alt="StealthBridge" width="520" />

# StealthBridge SDK

**TypeScript for private cross-border stablecoin payments on Stellar: the same code path the StealthBridge app uses, for developers and fintechs.**

[Architecture](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/ARCHITECTURE.md) · [Privacy model](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/PRIVACY-MODEL.md) · [Changelog](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/CHANGELOG.md) · [Roadmap](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/ROADMAP.md) · [Backend OpenAPI](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/specs/backend-openapi.v0.3.yaml)

![TypeScript ESM](https://img.shields.io/badge/TypeScript-ESM-0f1c24)
![Network: Stellar Testnet](https://img.shields.io/badge/network-Stellar%20Testnet-0d7867)
![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-0f1c24)

</div>

## Demo

[![StealthBridge demo: private stablecoin payments on Stellar Testnet](https://img.youtube.com/vi/QFb6yyijFn4/hqdefault.jpg)](https://www.youtube.com/watch?v=QFb6yyijFn4)

Watch the product demo on YouTube (Stellar Testnet, test assets only).

---

## Contents

- [Demo](#demo)
- [What this is](#what-this-is)
- [Status and versions](#status-and-versions)
- [Install](#install)
- [Quick start](#quick-start)
- [Privacy rails](#privacy-rails)
- [Read-only API client](#read-only-api-client)
- [Addresses and amounts](#addresses-and-amounts)
- [Signed-in account clients](#signed-in-account-clients)
- [Passkey accounts](#passkey-accounts)
- [Business payouts](#business-payouts-stealthbridgesdkbusiness)
- [Business treasury](#business-treasury-stealthbridgesdktreasury)
- [Cash in and out](#cash-in-and-out-stealthbridgesdkanchor)
- [Errors](#errors)
- [Private payments (`@stealthbridge/sdk/private`)](#private-payments-stealthbridgesdkprivate)
- [React and command line](#react-and-command-line)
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

| Version | npm dist-tag | Status |
| --- | --- | --- |
| `main` (unreleased) | — | Two changes waiting for the next release: relay token keys are checked against the published list (`GET /v1/relay/keys`), and `payPayout` claims a payout for one device before paying (`PAYOUT_BEING_PAID`). The sections below describe `main`. |
| `0.5.0-beta.3` | `beta` | Cash in and out through a Testnet anchor (`/anchor`), private payments in Node (`/node`), and payments that can't be sent twice after a lost connection. |
| `0.5.0-beta.2` | `beta` | Business payouts (`/business`), the team treasury (`/treasury`) and payment proofs for auditors. |
| `0.5.0-beta.1` | `beta` | A dedicated recovery key for passkey accounts (`createRecoveryKey`) and a sign-in key for users without a wallet. |
| `0.5.0-beta.0` | `beta` | Anonymous relay tokens (`createRelayTokens`): the relays no longer see which signed-in user a payment came from. For testing the app; `0.5.0` follows. |
| `0.4.0` | `latest` | First release after the confidential-payments reset: `@stealthbridge/sdk/private` (private payments, Testnet) and `@stealthbridge/sdk/passkey` (personal passkey account). Published by the tag-triggered release workflow with npm provenance. Fixes from the independent security review ship as `0.4.x`. |
| `0.4.0-next.8` | `next` (retired, still points here) | Last prerelease on the retired `next` channel, after the confidential-payments reset, with `@stealthbridge/sdk/private` and `@stealthbridge/sdk/passkey` (adds the personal passkey account). Published by the tag-triggered release workflow with npm provenance. |
| `0.3.0` | — | Published before the reset (MIT); deprecated. Contains the removed public-payment and corridor APIs; do not build new work on it. |

`0.4.0` was released before the independent security review finished (owner decision, 2026-12-16); review fixes follow as `0.4.x`. Releases follow [CONTRIBUTING.md › Versions and releases](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/CONTRIBUTING.md#versions-and-releases): stable versions on `latest`, rare `-beta.N` builds on `beta`.

| Capability | Status |
| --- | --- |
| Privacy-rail data, Testnet/mainnet gate, disclosure model | **Available** |
| Read-only backend client (readiness, features, network, recipients, transactions) | **Available** |
| Address and amount helpers | **Available** |
| Signed-in account clients (through the app's BFF) | **Available** |
| Passkey accounts (`@stealthbridge/sdk/passkey`) and the older OpenZeppelin kit helpers | **Available, Testnet only** |
| Business payouts (`/business`), team treasury (`/treasury`), cash in and out (`/anchor`), Node client (`/private/node`) | **Beta only**, Testnet only: not in `0.4.0` (`latest`); all four are in `0.5.0-beta.3` |
| Private payments: wallets, shielded keys, shield / send / scan / withdraw, receipts, key backup | **Released, Testnet only** (`@stealthbridge/sdk/private`; upstream pool code unaudited) |

Everything targets **Stellar Testnet with test assets**. Mainnet is refused.

## Install

```bash
npm install @stealthbridge/sdk
```

Requirements: Node 22+ or a modern browser. ESM only (`import`, no `require`).

Dependencies (from `package.json`): `@cloudflare/blindrsa-ts` (relay tokens) and `@noble/hashes`. Two optional peer dependencies are needed only for private payments: `stellar-private-payments` 0.5.0 and `@creit-tech/stellar-wallets-kit` 2.8.0 (see [Private payments](#private-payments-stealthbridgesdkprivate)).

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
| `PERSONAL_SHIELDED_POOL` | Stellar Private Payments at `95f1e45` (cli-v0.5.0): pinned Testnet pools (XLM and EURC, with and without a global view key; StealthBridge's own USDC pool in `stealthbridgePools`), token contracts, WASM hashes, authorisation tree for smart accounts, `release: { testnet: "enabled-test-assets", mainnet: "NO_GO" }`, blockers, disclosure model |
| `BUSINESS_CONFIDENTIAL_TOKEN` | OpenZeppelin Confidential Token v0.8.0: `release: { testnet: "not-built", mainnet: "NO_GO" }` |
| `railEnabled(rail, network)` | `true` only if the lock allows that rail on that network |
| `assertRailEnabled(rail, network)` | Throws `PrivacyRailUnavailableError` otherwise; there is no override, and the network is required |
| `personalPool(id)` | A pinned pool by contract id, or `null` (superseded pools are not offered) |
| `disclosureFor(rail, operation)` | Field-by-field visibility for `deposit`, `shielded-transfer`, `withdrawal` (and the Business rail's operations) |

What a private payment reveals:

| Operation | Public | Hidden |
| --- | --- | --- |
| `deposit` | Depositor, amount, time, fee payer, pool | Note owner |
| `shielded-transfer` | **The submitting address** (yours, or a shared relay account with `hideSender`), time, fee payer, pool | Recipient, amount |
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

Members, roles and removal: `readOrganizationTeam`, `changeTeam`. Invitation links: `submitTeamInviteAction`.

## Passkey accounts

`@stealthbridge/sdk/passkey` is the personal passkey account (`personal-passkey-v1`, OpenZeppelin `stellar-accounts` v0.8.0, contracts `accounts/`) on Stellar Testnet: a device passkey instead of a seed phrase, allowed only to deposit into the locked shielded pools, with the user's own Stellar wallet as guardian (it can only replace the passkey). Browser-only: WebAuthn and Web Crypto.

The account's address is public and hides nothing by itself. Deposits from it are public; privacy comes only from the shielded pool.

```ts
import { createPasskeyAccount, backupPasskeyKeys, deployPasskeyAccount, openPasskeyAccount, accountRelay, stellarRpc } from "@stealthbridge/sdk/passkey";
import { createPrivateClient, createRelayTokens } from "@stealthbridge/sdk/private";

// 1. Passkey (P-256, user verification required, PRF requested) and shielded-key seed. Nothing on-chain yet.
const { record, backupRequired } = await createPasskeyAccount({ guardian: walletAddress, userName: "Ada" });
// record.keySource: "passkey-prf" (keys follow the passkey) or "passkey-device-seed" (device-held).
if (backupRequired) await download(await backupPasskeyKeys(record, passphrase)); // required before deploying

// Both relays take anonymous tokens instead of the session (see "Hidden sender" below).
const tokens = createRelayTokens({ keyUrl: `${api}/v1/relay/tokens/key`, issueUrl: "/api/relay/tokens" });
await tokens.refill(); // while signed in, ahead of time

// Guardian: the user's wallet, or a separate key that isn't linked to it (PRIVACY-MODEL.md, "Passkey accounts"):
//   const { signer, backup } = await createRecoveryKey(passphrase);  // have the user save `backup` first
//   await activateRecoveryKey(signer.address, { rpc });              // Testnet: Friendbot creates its account
//   createPasskeyAccount({ guardian: signer.address, … }); deployPasskeyAccount(record, { guardian: signer, … });
// Later, to replace a lost passkey: replacePasskey(record, { guardian: await openRecoveryKey(file, passphrase), rpc }).

// 2. Deploy: the guardian wallet authorises the exact deployment (signAuthEntry); the relay pays.
await deployPasskeyAccount(record, { guardian: walletSigner, rpc: stellarRpc(rpcUrl), relay: accountRelay(`${api}/v1/account/smart-accounts/oz/relay`, { tokens }) });

// 3. Use it as the private client's account: deposits are passkey-signed and relay-paid.
const account = await openPasskeyAccount(record);
const client = createPrivateClient({ ...config, relayTokens: tokens, accountRelayUrl: `${api}/v1/account/smart-accounts/oz/relay`, relayUrl: `${api}/v1/relay/private` });
await client.connectPasskey(account);
await client.shield("EURC", "10"); // one passkey prompt
```

- **Address:** `contractId(network, guardian, sha256(credential id))`. The guardian deploys it, so nobody else can take the address, and it approves the constructor arguments (passkey key, guardian, the locked pools and tokens, daily limits, verifier and policy from `PERSONAL_PASSKEY_TESTNET`).
- **RP ID:** `PERSONAL_PASSKEY_TESTNET.webauthn.rpId` (`stealthbridge.vercel.app`), a copy of the contracts manifest checked by the tests. Don't hard-code another.
- **Shielded keys:** PRF output → HKDF-SHA256 → a 32-byte seed → a local Ed25519 key that only answers the SEP-53 key-derivation message (the device-key path). It is never funded and never signs a transaction. PRF counts only when the authenticator returns real output (at creation, else one assertion right after). Without it, the seed is random and device-held, and `deployPasskeyAccount` refuses with `BACKUP_REQUIRED` until a backup file is saved.
- **New device:** `restorePasskeyAccount({ rpc, guardian?, account?, backup? })` signs in with the account's current passkey. A first passkey's user handle names the guardian (the address follows); a replacement passkey's names the account. The account's on-chain passkey must be this one, and `guardian` (the signed-in recovery wallet) its guardian. The first passkey's PRF gives the same keys; otherwise pass `backup: { file, passphrase }` (the `backupPasskeyKeys` file): no PRF on that device, or a replaced passkey. `KEYS_MISSING` asks for it. `ACCOUNT_NOT_FOUND`: a replacement passkey made before this version names only the guardian; pass `account` (the C… address, under Details on a device that has it).
- **What the user needs to recover:** the passkey (synced or on the device) and, unless it is the first passkey with PRF, the backup file and its passphrase. After losing the passkey: the recovery wallet, the account address and the backup file (`replacePasskey({ account }, { guardian, rpc, backup })`).
- **Backup into an existing account:** `restorePasskeyBackup(record, { file, passphrase })` when this device's passkey can't recreate the keys. The file must be this account's and hold the keys the record names.
- **Deposits:** upstream's client (0.5.0) can only build a pool transaction for a G account that pays, so it proves and simulates the deposit for a stand-in (the asset issuer, which mints what it sends; the guardian for XLM). The SDK then rebuilds the same `transact` with the passkey account as `sender` (the proof doesn't bind the sender), re-simulates, checks the authorisation is exactly `transact` with one nested `transfer(account → pool)`, gets one passkey assertion and hands `{func, auth}` to the account relay. The stand-in never signs and never appears on-chain.
- **Signing:** `signPasskeyAuthEntry` produces OpenZeppelin v0.8.0's `AuthPayload` with one context rule id per context (deposit: the pool's rule, then its token's rule) and the WebAuthn assertion over the account's auth digest. Calls the account would refuse are refused before any prompt. Checked byte for byte against a passkey-signed Testnet transaction.
- **Sends and withdrawals** from a passkey session always use the hidden-sender relay (`relayUrl`): the account can't pay fees. Withdrawals go to a G account.
- **Guardian recovery:** `replacePasskey(record, { guardian, rpc })` creates a new passkey, has the guardian rotate it in (`rotate_passkey`, the guardian as the recovery rule's `Delegated` signer, signed with signAuthEntry; the guardian pays the fee), reads it back and stores the record with the new passkey. The record keeps the address and guardian; `rotated: true`. The shielded keys don't change (the notes belong to them) and become device-held: keep the backup file. It refuses before any prompt when the keys are neither on the device nor in `backup`. Lower level: `buildPasskeyRotation`, `rotatePasskey({ ..., record })`, `acceptRotatedPasskey`.
- **Signer check:** before each passkey prompt, `signAuthEntry` reads the account's `profile()` from Stellar: `ACCOUNT_MISMATCH` unless this passkey is the current signer (a replaced passkey is refused), and the context rule ids come from the account.
- Errors (appended codes): `PASSKEY_UNAVAILABLE`, `PASSKEY_REJECTED`, `BACKUP_REQUIRED`, `ACCOUNT_MISMATCH`, `ACCOUNT_NOT_FOUND`.

The older helpers for OpenZeppelin's shared kit account stay in the main entry: `OZ_SMART_ACCOUNTS_TESTNET`, `passkeyKeyData`, `passkeyDeploySalt`, `predictPasskeyWallet`, `walletAddressFromSalt`, `validRelaySubmission`, `validRelayResponse`.

## Business payouts (`@stealthbridge/sdk/business`)

One member asks, another approves, and the approver's browser proves and sends the payment from the approver's private balance.

```ts
import { createPayoutsClient, payPayout } from "@stealthbridge/sdk/business";

const payouts = createPayoutsClient(); // your app's signed proxy of /v1/business/payouts
await payouts.create(org, [{ recipient: "sbz1:…", asset: "EURC", amount: "250", reference: "Invoice 7" }]);
await payouts.approve(org, [id]);      // someone other than the person who asked
await payPayout(payout, { organizationId: org, payouts, client, account, hideSender: true });
```

- **Never twice:** the device notes that it started, and the transaction hash as soon as there is one. Calling again records a known payment instead of repeating it. If an earlier try is unclear it refuses with `PAYOUT_UNCERTAIN` until the user has checked (`checkedNotSent`). Before paying, the device claims the payout for ten minutes, so another device of the same approver is refused with `PAYOUT_BEING_PAID`.
- **`sent`** means the ledger shows the transaction succeeding on the asset's pool. The ledger can't show its recipient or amount.
- **StealthBridge's service can read a payout request**, recipient and amount included. Anyone outside the organisation can't.

**Showing payments to an auditor:** `createDisclosure` makes a file with only the chosen payouts. It is the business's own record, not a proof. `client.provePayments(receiptIds, { auditor, purpose })` proves payments you *received*; a payer can't prove who was paid, but the recipient can give them a proof. A proof can't be taken back, its holder can see when those notes are spent, and it stops verifying once the pool has moved on: check it soon with `client.verifyPaymentProof(proof)`.

## Business treasury (`@stealthbridge/sdk/treasury`)

A team account (`treasury-v1`, [contracts](https://github.com/stealthbridge-labs/stealthbridge-contracts)) that needs several approvals to move its **public** balance into a private pool. The treasury, its signers and its deposits are public.

```ts
import { readTreasury, proposeDeposit, approveProposal, encodeProposal, decodeProposal, executeProposal } from "@stealthbridge/sdk/treasury";

const state = await readTreasury(rpc, treasury, me);
const call = await client.prepareDepositFrom(treasury, "EURC", "1000"); // goes to my private balance
let p = await proposeDeposit(rpc, state, call, me);
p = await approveProposal(p, state, { kind: "wallet", signer });
const link = encodeProposal(p);                     // send this to the next approver
p = await decodeProposal(link, state);              // checks the call and every approval
await executeProposal(rpc, p, signer);              // anyone can pay the fee
```

Approvals travel in that text, so no server collects them. Put it after `#` in a link: browsers don't send that part. It holds only what the ledger shows once it is carried out. A deposit's proof can go stale when the pool gets busy; propose again if Stellar refuses it.

## Cash in and out (`@stealthbridge/sdk/anchor`)

Local money through an anchor (SEP-10 and SEP-24). Testnet only, and only Stellar's test anchor is turned on. **None of this is private:** the anchor learns who the user is, and the payment between the user's account and the anchor is public.

```ts
import { ANCHORS, createAnchorClient } from "@stealthbridge/sdk/anchor";

const anchor = createAnchorClient({ anchor: ANCHORS.testAnchor, signer: client.walletSigner()!, networkPassphrase, horizonUrl });
await client.withdraw(myAccount, "XLM", "5");                         // public: private balance → my account
const { url, transfer } = await anchor.start("withdrawal", { code: "XLM", issuer: null }, "5");
window.open(url, "_blank", "noopener");                               // the anchor asks who the user is
const t = await anchor.transfer(transfer.anchorTransactionId, "withdrawal");
if (t.payment) await anchor.pay(transfer.anchorTransactionId, { code: "XLM", issuer: null }, t.payment.amount); // public, never paid twice
```

Store or report only `transfer` (anchor, id, kind, status). Passkey accounts can't use anchors yet. Other anchors and business payouts: [docs/anchors.md](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/docs/anchors.md).

## Errors

| Error | When |
| --- | --- |
| `ApiError(status, path, code, traceId)` | Non-2xx, malformed, oversized or contradictory backend response (`502`), stale ledger (`503`, `STALE_LEDGER`) |
| `PrivacyRailUnavailableError` (`rail`, `network`, `blockers`) | `assertRailEnabled` on a network the lock doesn't allow |
| `AmountError` | Invalid, out-of-range or mixed-asset amounts |
| `TypeError` / `RangeError` | Invalid input before any request: malformed address or hash, bad option values |

Backend error codes are stable and append-only.

## Private payments (`@stealthbridge/sdk/private`)

Browser-only. Shield, send privately, receive, withdraw and keep receipts through the pinned [Stellar Private Payments](https://github.com/NethermindEth/stellar-private-payments) client. Testnet only: a mainnet passphrase throws `MAINNET_BLOCKED`.

Install the two optional peer dependencies the module loads on first use:

```bash
echo "@jsr:registry=https://npm.jsr.io" >> .npmrc
npm install @stealthbridge/sdk stellar-private-payments@0.5.0 \
  @creit-tech/stellar-wallets-kit@npm:@jsr/creit-tech__stellar-wallets-kit@2.8.0
```

Serve the pinned package's `js/` and `dist/` folders (`node_modules/stellar-private-payments/`) from your origin, e.g. under `/spp/`, pass that folder as `upstreamBaseUrl`. The SDK fetches every file of the upstream client itself (JavaScript, WebAssembly, workers), checks each against the sha256 pinned in the SDK (`UPSTREAM_ARTIFACTS`, generated from the npm tarball whose integrity the privacy lock pins) and only then runs it; circuit files are checked the same way inside the prover worker, and the circuit lock is the pinned `circuits.json`. A file that differs is refused with `ARTIFACT_MISMATCH` and nothing is signed or sent. Verified code is cached in Cache Storage under its sha256 and re-hashed on every read.

```ts
import { createPrivateClient, isPrivateError, TESTNET_DEPLOYMENT, TESTNET_POOLS } from "@stealthbridge/sdk/private";

const client = createPrivateClient({
  network: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",   // optional: public balances
  networkPassphrase: "Test SDF Network ; September 2015",
  deployment: TESTNET_DEPLOYMENT,                       // upstream's pinned deployment + our USDC pool
  pools: TESTNET_POOLS,                                 // { XLM, EURC: upstream's pools, USDC: StealthBridge's }
  upstreamBaseUrl: "/spp/",                             // the package's js/ and dist/, verified before use
  wallets: { walletConnect: { projectId, name, description, url, icons } },
});

const wallets = await client.listWallets();            // every Stellar Wallets Kit module, installed or not
const caps = await client.connect("varial");           // caps.keySource: "wallet-message" | "device-key"
const me = await client.getShieldedAddress();          // me.value: "sbz1:…", share as text or QR

await client.shield("EURC", "10", { onProgress });     // public deposit into the pool
await client.sendPrivately(recipient, "EURC", "4", { onProgress });  // recipient: "sbz1:…" or a registered G…
await client.sync();                                    // find payments addressed to this device
const { private: shielded } = await client.balances();
await client.withdraw(caps.address, "EURC", "2", { onProgress });    // public withdrawal
const receipts = await client.receipts();               // each row says private or public
```

| Topic | Behaviour |
| --- | --- |
| Assets | EURC and XLM through upstream's Testnet pools; USDC through StealthBridge's own Testnet pool (upstream has none): upstream's pool code on upstream's verifier and association sets, so one shielded address covers all three. `withStealthBridgePools` refuses a manifest that pool is not attached to. |
| Wallets | One signer interface over Stellar Wallets Kit 2.8.0: Varial (formerly Freighter), xBull, LOBSTR, Albedo, Rabet, Hana, HOT, Klever, OneKey, Bitget, Ledger, Trezor, WalletConnect (needs `walletConnect` config; Testnet chain only). |
| Shielded keys | At connect the wallet signs upstream's key-derivation message (SEP-53). If the signature verifies against the account, keys are derived from it: the same account gives the same keys in every SEP-53 wallet. Otherwise (Albedo, Rabet, Ledger, Trezor, or a non-compliant signature) the device holds an Ed25519 key, sealed with a non-extractable WebCrypto key in IndexedDB, that owns the notes while the wallet signs and pays. |
| Backup | `backupKeys(passphrase)` returns an encrypted file (Argon2id 64 MiB / 3 passes / 4 lanes, AES-256-GCM, bound to the network and purpose; older PBKDF2 files still restore; see PRIVACY-MODEL.md, "Key handling"). It is required for device keys; losing it loses the notes. `restoreKeys(file, passphrase)` on a new device, `forgetKeys()` to wipe keys, notes and receipts from this device. |
| Progress | `onProgress` receives `preparing`, `proving` (elapsed time, no fake percentage), `awaiting-signature`, `submitting`, `awaiting-confirmation`, `confirmed`. |
| Pool code check | Before the first proof in a session the SDK reads each configured pool's instance (`getLedgerEntries`) and checks its WASM hash against the privacy lock. A pool that runs other code, is missing, or isn't in the lock refuses with `POOL_CODE_MISMATCH` before anything is proved or sent. Archived instances are reported by `poolCodeStatus()` as `archived` (same code; a transaction restores them). Your own pools: pass `poolCode: { <contract id>: <wasm sha256> }`. |
| RPC endpoints | `rpcUrl` is primary; `rpcUrls` adds fallbacks, tried in order when an endpoint is down, returns HTTP 5xx or rate-limits (429). With fallbacks set, each endpoint's `getNetwork` passphrase must equal `networkPassphrase`, so failover never lands on another network. The SDK's own reads fail over per request; the upstream client takes one URL, so at connect it gets the first endpoint whose `getHealth` is healthy. A managed provider (several serve RPC and Horizon on one endpoint) plugs in as another entry, e.g. `rpcUrls: ["https://<provider>/<your-key>"]`; keep provider keys out of public client bundles unless the provider issues browser-safe, origin-restricted keys. |
| History | Stellar RPC keeps about 7 days of events. A device that has to rebuild older pool history (new device, or pools older than the window) needs a history service: pass `bootnodeUrl`, an upstream SPP bootnode that follows the same contracts (StealthBridge runs one at `https://stealthbridge-backend.vercel.app/v1/history`). The RPC stays primary; upstream reads the bootnode only for ledgers the RPC no longer holds, and the bootnode sees the device's IP and timing, never keys or notes. Without one, such a device gets `HISTORY_UNAVAILABLE` at connect instead of a timeout mid-payment. The bootnode is untrusted: after each catch-up the upstream client compares every synced contract with its on-chain `event_chain()` and refuses reads and spends on any difference, which the SDK reports as `HISTORY_MISMATCH`; at spend time the pool also checks the proof's Merkle root and nullifiers. |
| Hidden sender | `sendPrivately(…, { hideSender: true })` and `withdraw(…, { hideSender: true })` submit through the StealthBridge relay (`relayUrl`): it leases one of a few shared channel accounts, upstream builds the pool transaction with that channel as source and pool `sender`, the relay signs only that `transact` (locked pool, no deposit, capped fee) and upstream submits. The ledger shows the channel, not you; the notes stay yours. The relay sees the transaction it signs and the device's IP address, never keys or the session: each payment spends one anonymous token from `relayTokens` (`createRelayTokens`), which the server signed without seeing it. Call `refill()` when the user opens the app, not right before or after a payment; it asks for a full batch only when fewer than half are left. `RELAY_TOKENS_EMPTY` means there are none left. If the relay fails the call fails with a `RELAY_*` code; it never falls back to your address. Deposits always come from your own account. |
| Confirmation | A receipt exists only after the transaction is read back from Stellar RPC as `SUCCESS`. |
| Errors | Every failure is a `PrivateError` with a stable `code`: `WALLET_REJECTED`, `UNSUPPORTED_WALLET`, `INSUFFICIENT_BALANCE`, `POOL_REFUSED`, `PROOF_FAILED`, `NETWORK`, `KEYS_MISSING`, `INVALID_INPUT`, `MAINNET_BLOCKED`, `HISTORY_UNAVAILABLE`, `RELAY_UNAVAILABLE`, `RELAY_REFUSED`, `RELAY_RATE_LIMITED`, `RELAY_TOKENS_EMPTY`, `HISTORY_MISMATCH`, `NO_PREVIOUS_DEPLOYMENT`, `MOVE_INCOMPLETE`, `PASSKEY_UNAVAILABLE`, `PASSKEY_REJECTED`, `BACKUP_REQUIRED`, `ACCOUNT_MISMATCH`, `ACCOUNT_NOT_FOUND`, `ARTIFACT_MISMATCH`, `PAYMENT_UNCONFIRMED`, `WALLET_FAILED`, `PAYOUT_BEING_PAID`. |
| Code integrity | With `upstreamBaseUrl`, every upstream file is verified before it runs (see [PRIVACY-MODEL.md](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/PRIVACY-MODEL.md#integrity-of-the-proving-code)). The page needs a Content-Security-Policy that allows `blob:` for `script-src`, `worker-src` and `connect-src` (verified code runs from Blob URLs) and `'wasm-unsafe-eval'`; it never needs `'unsafe-eval'`. `circuitsBaseUrl`, `circuitLock` and `loadUpstream` without `upstreamBaseUrl` remain for tests and custom hosting, and are not verified by the SDK. |
| Proving | Upstream's prover Web Worker, multi-threaded only on a cross-origin isolated page (about 2x faster on 8 threads). Upstream allows each proof 30 seconds; a timeout before anything was signed is retried once, otherwise it is `PROOF_FAILED` and nothing is sent. |
| Same keys everywhere | The same account derives the same shielded keys in the browser and in upstream's CLI, checked against fixed vectors (`tests/fixtures/spp-key-vectors.testnet.json`). |

### When the result of a payment isn't seen

If the connection drops after a payment was signed, the call throws `PaymentUnconfirmedError` (`PAYMENT_UNCONFIRMED`) with `txHash`. Don't offer to pay again: the first one may still go through. Ask `client.checkPayment(txHash)`, which answers `confirmed` (with the receipt), `waiting`, `failed` or `not-found`. Until it is known, the client refuses other payments on this device, also after a reload. The record is per device: don't repeat the payment from another one.

### In Node.js (`@stealthbridge/sdk/private/node`)

The same client for servers, scripts and tests, on Node.js 22 or later. Same proofs, same file checks, same errors, Testnet only. Install `stellar-private-payments@0.5.0` next to the SDK; wallets aren't needed.

```ts
import { createAccount, createNodePrivateClient } from "@stealthbridge/sdk/private/node";

const { client, keys, close } = await createNodePrivateClient({ directory: "./data", passphrase, create: true, bootnodeUrl });
const account = await createAccount(keys);               // or createAccount(keys, "S…") to import, openAccount(keys) later
await client.connectSigner("local-key", account);        // the account needs some test XLM
await client.shield("XLM", "5");
await client.sendPrivately(recipient, "XLM", "2");
await close();                                           // ends the workers; without it the process keeps running
```

- **Keys:** one file, `keys.json` (mode 0600), encrypted as a whole with AES-256-GCM under a key from your passphrase (Argon2id, the backup file's cost). Nothing is written unencrypted. Upstream's note database sits next to it and is encrypted by upstream. Back it up by copying it: it also holds the Stellar account's key, which `backupKeys` doesn't include. Without the file or its passphrase, the money is lost.
- **Who can see what:** whoever runs the process can spend its money and read its payments. Use it for your own funds, never to hold keys for your users.
- **One at a time:** one client per process and one process per folder.
- **Memory:** proving needs about 1 GB and uses every core; limit it with `proverThreads`.

A complete script: [`examples/node/send.mjs`](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/examples/node/send.mjs).

### When the pools are redeployed

Upstream redeploys its Testnet pools when it changes the trusted setup (its next, larger ceremony is planned). Notes do not move by themselves: a user's notes stay in the pools they were made in, and only the pools' verifiers know the old proving keys. So after a redeploy the app reads both deployments and lets the user move their funds across.

```ts
const client = createPrivateClient({
  // …as above, for the new deployment…
  deployment: newDeployment,
  pools: newPools,
  storageDirectory: "deployment-2026-12",       // a fresh directory for the new deployment
  previousDeployment: {
    deployment: oldDeployment,                   // the deployments.json you used until now (with your own pools)
    pools: oldPools,                             // same shape as `pools`
    circuitsBaseUrl: "/spp-previous/circuits/",  // the circuits its verifier was built for
    circuitLock: oldCircuitLock,
    // storageDirectory omitted: it keeps the history this device already synced
  },
});

const { private: current, previous } = await client.balances();   // previous?.private, previous?.unavailable
const receipt = await client.moveToCurrentPool("EURC", { onProgress }); // e.step: "withdraw" | "deposit"
```

What the move does and shows, in this order:

1. Reads what is spendable in the previous pool after its fees, and checks the current pool would accept that deposit. If not, nothing moves.
2. **Public:** withdraws it to the user's own account and waits until Stellar confirms it. `hideSender` sends this step through the relay; the account still receives it.
3. **Public:** deposits the same amount from that account into the current pool (the pool's fee comes out of it).

Both edges show the amount, the account and the time, so anyone can link the old and the new pool position. Earlier private payments inside the old pool stay private. Say this to users before they approve (`receipt.rows` has it in plain words). If the deposit fails after the withdrawal, the call throws `MoveIncompleteError` (`MOVE_INCOMPLETE`): with `deposit: "not-sent"` the funds are in the user's public balance and nothing was lost; with `"unconfirmed"` the deposit was submitted but not seen confirmed, so check balances before retrying. It never reports success early.

**Checklist for app integrators** when upstream announces a redeploy:

- [ ] Keep the old `deployments.json` (plus your own pools) and the old circuits and `circuits.json`, and serve the old circuits at a second path. If upstream ships a new client version, keep serving the old one too and pass it as `previousDeployment.loadUpstream`.
- [ ] Check the new manifest's `kdf_domain`. Same domain: one wallet signature covers both deployments. Another domain: SEP-53 wallets are asked to sign a second key-derivation message at unlock; tell users why. Device-key users need nothing extra.
- [ ] Give the new deployment a new `storageDirectory` and leave `previousDeployment.storageDirectory` unset.
- [ ] Keep a history service for the old contracts: devices that rebuild old history need it past the RPC's ~7-day window. StealthBridge's `/v1/history` must keep archiving the previous deployment's contracts (backend change, not in this SDK); otherwise set `previousDeployment.bootnodeUrl` to one that does.
- [ ] If you use `hideSender` for the withdrawal, the relay must accept the previous pool's contract.
- [ ] Previous pools must stay alive on Testnet (TTL) until users have moved; the StealthBridge TTL keeper covers locked previous deployments.
- [ ] Show "Funds in the previous pool" only when `balances().previous` holds something, and show the move's public steps before the wallet prompt.
- [ ] Mainnet stays refused: a previous deployment on another network throws `MAINNET_BLOCKED`.

### Page headers for faster proofs

Send `Document-Isolation-Policy: isolate-and-credentialless` on the HTML page that runs private payments (exported as `PROVER_ISOLATION_HEADERS`). Do **not** use `Cross-Origin-Opener-Policy: same-origin` with `Cross-Origin-Embedder-Policy`: that also enables threads but breaks popup wallets (Albedo, xBull web) and WalletConnect's iframe. Browsers without Document-Isolation-Policy (Safari, Firefox) prove on one thread.

```ts
// next.config.ts
import { PROVER_ISOLATION_HEADERS } from "@stealthbridge/sdk/private";
export default {
  async headers() {
    return [{ source: "/send/:path*", headers: Object.entries(PROVER_ISOLATION_HEADERS).map(([key, value]) => ({ key, value })) }];
  },
};

// before connecting: what this page offers the prover
proverEnvironment();   // { crossOriginIsolated, sharedMemory, cores, expected: "threaded" | "serial" }
```

The `./private` entry is browser-only: its module graph imports only its own files and the two optional peers (checked by `tests/private-exports.test.mjs`). The rest of the package (`@stealthbridge/sdk`) is the typed API client.

The whole flow in Node on a local Stellar network, with the pinned contracts: `npm run build && tests/network/run-local.sh ../stealthbridge-contracts`.

Browser end-to-end test and proving benchmark: `tests/browser/run.mjs` (local quickstart, or `--network testnet --pool C…` with fresh friendbot keys; `--vectors-only` for the same-keys check).

## React and command line

- [`packages/react`](https://github.com/stealthbridge-labs/stealthbridge-sdk/tree/main/packages/react) (`@stealthbridge/react`): hooks for the wallet, private balance, private payments and receipts.
- [`packages/cli`](https://github.com/stealthbridge-labs/stealthbridge-sdk/tree/main/packages/cli) (`@stealthbridge/cli`): the `stealthbridge` command, for people, scripts and monitoring.

Neither is published on npm yet: use them from this repository (`npm run test:packages` builds and tests both). Their `package.json` versions follow the SDK's.

A complete Next.js app to copy: [`examples/nextjs-starter`](https://github.com/stealthbridge-labs/stealthbridge-sdk/tree/main/examples/nextjs-starter).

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
npm run verify   # version check, generated API types, typecheck, build, tests
PRIVACY_LOCK_FILE=../stealthbridge-contracts/integrations/privacy-dependency-lock.v2.json node scripts/check-privacy-lock.mjs
```

| Script | Does |
| --- | --- |
| `npm run build` | `tsc` to `dist/` |
| `npm test` | Build, then node tests |
| `npm run test:package` | Packs the tarball and installs it into isolated Node, TypeScript and Next.js consumers (server and client components) with size budgets |
| `npm run test:packages` | Builds, tests and checks `packages/react` and `packages/cli` |
| `npm run docs` | API reference into `artifacts/docs`; fails on undocumented exports |
| `npm run generate:api-types` / `check:api-types` | Regenerate / verify `src/generated/api-wire.ts` from `specs/backend-openapi.v0.3.yaml` (a byte-for-byte mirror of the backend's `api/openapi.yaml`) |
| `node scripts/check-privacy-lock.mjs` | Compare pools, code hashes and per-network release with the contracts lock (CI reads it from GitHub) |

Layout: `src/` (modules listed in [ARCHITECTURE.md](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/ARCHITECTURE.md)), `tests/` (node tests and consumer fixtures), `specs/` (pinned OpenAPI), `scripts/`.

## Contributing, security, license

- [CONTRIBUTING.md](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/CONTRIBUTING.md): checks and rules.
- [SECURITY.md](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/SECURITY.md): report vulnerabilities privately through GitHub security advisories.
- [Code of Conduct](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/CODE_OF_CONDUCT.md).
- [Apache-2.0 license](https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/LICENSE).

Related: [Frontend](https://github.com/stealthbridge-labs/stealthbridge-frontend) · [Backend](https://github.com/stealthbridge-labs/stealthbridge-backend) · [Contracts](https://github.com/stealthbridge-labs/stealthbridge-contracts) · [Organisation](https://github.com/stealthbridge-labs)
