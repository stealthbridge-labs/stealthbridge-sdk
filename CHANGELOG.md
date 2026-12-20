# Changelog

Notable user-visible SDK changes are recorded here. Versions follow [Semantic Versioning](https://semver.org/) once release publication is authorized.

## 0.5.0-beta.3

### Minor Changes

- 5445e34: New entry `@stealthbridge/sdk/anchor`: local money in and out through a SEP-24 anchor on Testnet, with `client.walletSigner()` to sign for it. It checks the anchor's sign-in request before the wallet sees it, pays only the amount the user was shown, and never pays a withdrawal twice. New error codes `ANCHOR_UNAVAILABLE` and `ANCHOR_UNTRUSTED`.
- 881eb88: Private payments in Node.js: `@stealthbridge/sdk/private/node` runs the same client on Node 22 or later, with proving in worker threads and the keys in one encrypted file (mode 0600). Every file of the proving client is still checked against the pinned hashes before it runs.
- d88100f: New packages with the same version as the SDK: `@stealthbridge/react` (hooks for wallet, private balance, private payments and receipts) and `@stealthbridge/cli` (`stealthbridge` command: keys, balance, shield, send, withdraw, and checks of the history service and the privacy lock). Every public export is documented, with an API reference and an errors page built in CI.
- ac85765: `TESTNET_DEPLOYMENT` in `@stealthbridge/sdk/private`: the pinned Testnet deployment, so apps no longer copy upstream's `deployments.json`. New example: `examples/nextjs-starter`.

### Patch Changes

- 69e9301: A lost connection no longer leads to paying twice. Each payment is written down on the device before it is sent. If its result isn't seen, the call throws `PaymentUnconfirmedError` (`PAYMENT_UNCONFIRMED`) with the transaction hash, `checkPayment(txHash)` says what became of it, and no other payment starts until that is known.
  
  - `restoreKeys` refuses to replace a private key that isn't backed up and may hold money.
  - A wallet that fails to sign once (`WALLET_FAILED`) no longer opens a different, empty private balance.
  - Cash-out can't pay the partner twice from two tabs, and uses Stellar's clock instead of the device's.
  - Passkey and treasury deposits check that the approval matches the request exactly.

## 0.5.0-beta.2

### Minor Changes

- 17624d5: Business payouts, the treasury account and payment proofs (Testnet).
  
  - **New `@stealthbridge/sdk/business`:** `createPayoutsClient` (ask, approve, reject, cancel), `payPayout` (the approver pays privately from their own browser; a retry after a crash never pays twice), and `createDisclosure` / `readDisclosure` for showing chosen payments to an auditor.
  - **New `@stealthbridge/sdk/treasury`:** read a team's treasury account, propose a deposit or a member change, collect approvals from passkeys and wallets without a server, and carry it out.
  - **New in `PrivateClient`:** `provePayments` and `verifyPaymentProof` (upstream's selective disclosure, for payments you received), and `prepareDepositFrom` (a deposit into your private balance that a treasury pays).
  - **Organisation clients:** `changeTeam`, `mayChange`, and invitation links in `submitTeamInviteAction`, which now returns the created or joined link. Organisations can be `active`.
  - **New error codes:** `NOT_A_SIGNER`, `APPROVALS_MISSING`, `PROPOSAL_EXPIRED`, `ALREADY_DONE`, `PAYOUT_NOT_PAYABLE`, `PAYOUT_UNCERTAIN`, `SERVICE`.

## 0.5.0-beta.1

### Minor Changes

- e4817d2: A dedicated recovery key for passkey accounts, so the account isn't linked on the ledger to the user's everyday wallet and a user without a wallet can have one. In `@stealthbridge/sdk/passkey`:
  
  - `createRecoveryKey(passphrase)` makes the key and returns it only as an encrypted backup file, plus a signer to pass as `guardian`. `openRecoveryKey(file, passphrase)` opens it again to replace a lost passkey. The signer refuses anything but its own account's approvals, on Testnet.
  - `activateRecoveryKey(address, { rpc })` creates the key's account on Testnet through Friendbot.
  - `PasskeyAccount.signInIdentity()`: a key that only signs in to an app, the same on every device, for users without a wallet.
  - `replacePasskey({}, { guardian, backup, rpc })` takes the account from the key backup file, so a user on a new device doesn't have to know its address.

## 0.5.0-beta.0

### Minor Changes

- dbe18b6: Anonymous relay tokens. The hidden-sender relay and the account relay take one blind-signed, single-use token per payment instead of the signed-in session, so StealthBridge can't tell which user a payment came from.
  
  - **New:** `createRelayTokens({ keyUrl, issueUrl })` in `@stealthbridge/sdk/private`, with `refill()`, `available()` and `take()`, and the error code `RELAY_TOKENS_EMPTY`.
  - **Breaking:** pass `relayTokens` to `createPrivateClient` to use `relayUrl` or `accountRelayUrl`, and point both at the backend itself, not at a signed-in route of your app. Requests to them no longer carry cookies.
  - **Breaking:** `accountRelay(url, { tokens, fetch? })`; the second argument used to be `fetch`.
  - **Dependency:** `@cloudflare/blindrsa-ts` 0.4.6 (RFC 9474 blind RSA), pinned exactly and loaded only when tokens are fetched.

## 0.4.0

### Minor Changes

- 341e451: Private payments and passkey accounts: key handling review and hardening (C3, #49). Existing keys, devices and backup files keep working.
  
  **Changed**
  
  - Key backups (`backupKeys`, `backupPasskeyKeys`) are written in format version 2: Argon2id (64 MiB, 3 passes, 4 lanes; RFC 9106's second recommended option) and AES-256-GCM, with the format version, network passphrase, purpose (`wallet-keys` / `passkey-account-keys`) and every parameter authenticated. The passphrase is NFC-normalised. Making or opening a backup now takes about a second on a laptop (a few seconds on a phone).
  - Restoring reads version 1 (PBKDF2) files as before. A version 2 file for another network is refused; the passkey restore paths accept only passkey-account backups.
  - New runtime dependency: `@noble/hashes` 2.5.0 (Argon2id, pure JavaScript, pinned exactly).
  
  **Fixed**
  
  - Secret byte arrays (device seed, note database key, backup plaintext, Argon2id output) are wiped after use; the note database key is no longer kept for the session after the database opens.
  - A backup whose decrypted content fails to parse no longer surfaces the parser's message (which quotes the text).
  
  **Docs**
  
  - PRIVACY-MODEL.md "Key handling": SEP-53 derivation path (upstream's exact strings), device-key storage and what it does and doesn't protect against, passkey PRF salt and HKDF context, the backup format with measured costs, wiping limits, and test vectors checked by the tests.
- 3c33153: Passkey accounts: accept a rotated passkey, restore after a rotation, restore a key backup.
  
  **Added**
  
  - Passkey accounts after a guardian rotation (`@stealthbridge/sdk/passkey`). The record names the account (address, guardian) apart from its current passkey: `PasskeyAccountRecord.rotated` (optional) marks a passkey the guardian put in place of the first one, whose credential no longer derives the address. `replacePasskey(record | { account }, { guardian, rpc, backup? })` creates the new passkey, has the guardian rotate it on-chain, reads it back and stores the updated record; it works from the account address alone on a new device after a lost passkey (with the backup file). `rotatePasskey` takes an optional `record` to update; `acceptRotatedPasskey` does that step alone.
  - `restorePasskeyAccount` takes `account`, `guardian` and `backup`: a replacement passkey's user handle names the account, so it restores on a new device; `account` covers older replacement passkeys; `guardian` makes sure the account is the signed-in recovery wallet's. `restorePasskeyBackup(record, { file, passphrase })` restores a `backupPasskeyKeys` file into a passkey account on a device whose passkey can't recreate the shielded keys (no PRF there, or a replaced passkey). Same keys, so the same notes are found.
  - `ACCOUNT_NOT_FOUND` (appended code): no account found for this passkey; give the address. `parsePasskeyUserHandle`, `PASSKEY_TESTNET_RPC_URL`.
  
  **Changed**
  
  - `PasskeyAccount.signAuthEntry` reads the account from Stellar before the passkey prompt: it refuses with `ACCOUNT_MISMATCH` unless this passkey is the account's current signer, and takes the context rule ids from the account's `profile()`. It uses the `rpc` given to `openPasskeyAccount` or to the call (the private client passes its own), else `PASSKEY_TESTNET_RPC_URL`. `readAccountProfile` also returns the rule ids; its `source` is optional.
  - After a rotation the shielded keys stay the ones the notes belong to and become device-held (`keySource: "passkey-device-seed"`): a replacement passkey's PRF never recreates them, so keep the backup file. Shielded keys still come only from the first passkey's PRF output, the device seed or the backup file, never from on-chain data.
  - `createPasskeyAccount` adds the account to `listPasskeyAccounts` straight away.
- 18334dd: Private payments: before the first proof in a session, check that every configured pool (and the previous deployment's) still runs the code the privacy lock pins, in one `getLedgerEntries` call through the RPC failover pool. A mismatch, a missing instance or a pool the lock doesn't know refuses with the new `POOL_CODE_MISMATCH` code; nothing is proved or sent. Archived instances are a warning (`poolCodeStatus()`). New option `poolCode` (contract id → WASM sha256) for integrators' own pools; `false` skips the check (tests and local networks only).
- 21e7f8b: Private payments: verify every file of the upstream proving client before it runs (C2, #48).
  
  **Added**
  
  - `upstreamBaseUrl` in `createPrivateClient`: where the pinned `stellar-private-payments` 0.5.0 package's `js/` and `dist/` are served. The SDK fetches the entry module, WebAssembly and workers itself, checks each against the sha256 and size pinned in the SDK, and runs only verified bytes (Blob URLs, WebAssembly passed as bytes, workers started from verified code). Circuit files upstream fetches are checked in the prover worker before upstream reads them; the circuit lock is the pinned `circuits.json`. Verified code is cached in Cache Storage under its sha256 and re-hashed on read.
  - `ARTIFACT_MISMATCH` (appended code): a file differs from the pinned release; nothing was proved, signed or sent.
  - `UPSTREAM_ARTIFACTS` (the manifest, generated by `scripts/upstream-artifacts.mjs` from the integrity-checked npm tarball and checked against the privacy lock in tests), `loadVerifiedUpstream`, `ARTIFACT_CACHE`.
  
  **Changed**
  
  - `circuitsBaseUrl` and `circuitLock` are optional with `upstreamBaseUrl` (defaults: its `dist/circuits/` and the pinned lock; any other lock is refused). Without `upstreamBaseUrl` they are still required and nothing is verified. With `upstreamBaseUrl`, `loadUpstream`, `proverWorkerUrl` and `storageWorkerUrl` are refused (`INVALID_INPUT`).
  - Pages using `upstreamBaseUrl` need `blob:` in the Content-Security-Policy's `script-src`, `worker-src` and `connect-src`, and `'wasm-unsafe-eval'`.

### Patch Changes

- a2d98f8: Private payments: two tabs (or two concurrent calls) using a fresh device at once could each create the key that seals device secrets, leaving one secret sealed under a key that was then overwritten and unreadable (with it, the notes it protects). The key is now created once per store; `IndexedDbKeyStore` writes it atomically (`putIfAbsent`, optional on custom `KeyStore`s) (C3, #49).

## 0.4.0-next.8 (prerelease, npm `next`)

### Added

- `@stealthbridge/sdk/passkey`: the personal passkey account (`personal-passkey-v1`, OpenZeppelin stellar-accounts v0.8.0) on Testnet. `createPasskeyAccount` (WebAuthn P-256, user verification required, PRF at create or the first assertion; returns `keySource` `passkey-prf` or `passkey-device-seed` and `backupRequired`), `backupPasskeyKeys`, `deployPasskeyAccount` (guardian-authorised, relay-paid, read back on-chain), `openPasskeyAccount`, `restorePasskeyAccount`, `signPasskeyAuthEntry`, `signAccountAuthEntry`, `buildPasskeyRotation` / `rotatePasskey`, `accountRelay`, `PERSONAL_PASSKEY_TESTNET` (the contracts manifest, including the RP ID).
- `connectPasskey(account)` and `accountRelayUrl` in `createPrivateClient`: a passkey account as the pool sender for `shield` (passkey-signed, relay-paid) with shielded keys from the PRF (or device) seed. Sends and withdrawals from it always use the hidden-sender relay. `balances().public` reads the account's token balances.
- `ShieldedKeySource` values `passkey-prf` and `passkey-device-seed`; error codes `PASSKEY_UNAVAILABLE`, `PASSKEY_REJECTED`, `BACKUP_REQUIRED`, `ACCOUNT_MISMATCH` (appended; existing codes unchanged).

### Fixed

- `validRelayResponse` accepts the relay's `kind: "pool"` (a sponsored pool deposit), which the backend already returned.

## 0.4.0-next.7 (prerelease, npm `next`)

### Added

- `previousDeployment` in `createPrivateClient`, for when upstream redeploys the Testnet pools (e.g. for its next trusted-setup ceremony): the retired deployment's `deployment` and `pools` (same shapes as today's), optionally its own `circuitsBaseUrl`/`circuitLock`, `bootnodeUrl`, `loadUpstream` and `storageDirectory`. It runs its own upstream client with its own storage directory. With the same kdf domain the one key-derivation signature covers both deployments; with another domain a SEP-53 wallet signs a second message at connect. A previous deployment that can't open never fails `connect`.
- `storageDirectory` (upstream `Storage.open({ directory })`): the current and previous deployments must use different ones.
- `Balances.previous` (only with `previousDeployment`): the private balance per asset in the previous pools, or `unavailable` with a code. `private` still means the current deployment, so existing callers are unchanged.
- `moveToCurrentPool(asset, { onProgress, signal, hideSender })`: withdraws everything spendable in the previous pool (`maxSpend`) to the user's own account, waits for Stellar to confirm it, then deposits that amount into the current pool. Checks the current pool would accept the deposit before anything moves. Progress events carry `step: "withdraw" | "deposit"`. Returns a `MoveReceipt` whose rows say plainly what was public: both transactions, the amount and the account at both edges, and that this links the old and new pool positions. `hideSender` applies to the withdrawal only.
- `NO_PREVIOUS_DEPLOYMENT` and `MOVE_INCOMPLETE` (appended codes). `MoveIncompleteError` (a `PrivateError`) carries the confirmed withdrawal receipt and whether the deposit was `not-sent` (funds are in the public balance) or `unconfirmed` (check balances before retrying).

## 0.4.0-next.6 (prerelease, npm `next`)

### Added

- `rpcUrls` in `createPrivateClient`: fallback Stellar RPC endpoints behind `rpcUrl`. The SDK's reads fail over per request on network errors, HTTP 5xx and 429 and stick to the endpoint that answered; at connect the upstream client gets the first healthy endpoint. With fallbacks set, an endpoint whose `getNetwork` passphrase differs from `networkPassphrase` is never used. One URL behaves as before.

## 0.4.0-next.5 (prerelease, npm `next`)

### Added

- `HISTORY_MISMATCH` (appended `PrivateErrorCode`, existing codes unchanged). Upstream's client (stellar-private-payments #797, in the pinned 95f1e45) compares the history it synced from the RPC or a bootnode with each pool's and the key registry's on-chain `event_chain()`, and fails reads and spends when events were altered, added, reordered or withheld. Those failures carry no code upstream, so they used to surface as `NETWORK`. `sync()`, `balances()` and note scans now refuse with `HISTORY_MISMATCH` and show no unverified amount.

## 0.4.0-next.4 (prerelease, npm `next`)

### Added

- `hideSender` on `sendPrivately` and `withdraw`, with `relayUrl` in `createPrivateClient`: the operation runs as a leased StealthBridge relay channel account (upstream `signerAddress`), so the ledger shows the channel instead of the user. Notes stay the user's (`userAddress`). The relay signs only the pool transaction; idempotency keys are the transaction's SHA-256.
- `Receipt.senderHidden` and a receipt row naming the relay account; `hideSenderAvailable()`.
- `RELAY_UNAVAILABLE`, `RELAY_REFUSED`, `RELAY_RATE_LIMITED` (appended codes). A relay failure never falls back to sending from the user's address.

## 0.4.0-next.3 (prerelease, npm `next`)

### Added

- `bootnodeUrl` in `createPrivateClient`: an upstream SPP bootnode for catching up past Stellar RPC's ~7-day event window. Upstream reads it only for ledgers the RPC no longer holds.
- `HISTORY_UNAVAILABLE` (new `PrivateErrorCode`, existing codes unchanged): at connect, when upstream's probe says the device needs older history and no bootnode is configured; and when upstream reports `RPC_SYNC_GAP` during an operation. Before, such a device failed mid-payment with a `NETWORK` timeout.

## 0.4.0-next.2 (prerelease, npm `next`)

### Changed

- The npm page is kept accurate: README links and the logo are absolute so they render on npmjs.com, the version table names each dist-tag, and package description and keywords describe private USDC and EURC payments. `tests/npm-metadata.test.mjs` fails the build when the README, CHANGELOG, licence or keywords drift from `package.json`.

## 0.4.0-next.1 (prerelease, npm `next`)

### Added

- `@stealthbridge/sdk/private`: private payments in the browser over the pinned Stellar Private Payments client (`stellar-private-payments@0.5.0`, optional peer dependency). `createPrivateClient` implements the agreed `PrivateClient`: `listWallets`, `connect`, `getShieldedAddress`, `register`, `shield`, `sendPrivately`, `sync`, `balances`, `withdraw`, `receipts`, `backupKeys`, `restoreKeys`, `forgetKeys`, `lastBackupAt`, plus `connectSigner` and `proverInfo`.
- Wallets through Stellar Wallets Kit 2.8.0 (optional peer dependency from JSR) behind one signer. Shielded keys come from the wallet's SEP-53 signature when it verifies against the account, otherwise from a device-held Ed25519 key sealed with a non-extractable WebCrypto key.
- Passphrase-encrypted key backup (PBKDF2-SHA256 600k, AES-256-GCM), restore on a new device, and wipe.
- `PrivateError` with stable `PrivateErrorCode`s, and progress events (`preparing`, `proving`, `awaiting-signature`, `submitting`, `awaiting-confirmation`, `confirmed`). A receipt exists only after the transaction reads back as SUCCESS.
- `UPSTREAM_PIN` and a test that fails the build when it, the peer dependency or the browser harness drift from the canonical privacy lock.
- `encodeAccountAddress` (G… StrKey from a 32-byte Ed25519 key).
- `PROVER_ISOLATION_HEADERS` (`Document-Isolation-Policy: isolate-and-credentialless`) and `proverEnvironment()`: threaded proving without COOP/COEP, which break popup wallets.
- Upstream worker timeouts: background sync pauses during an operation; one retry while nothing has been signed; a proving timeout is `PROOF_FAILED` instead of `POOL_REFUSED`, and a wallet rejection reported as a failed result is `WALLET_REJECTED`.
- Each Stellar Wallets Kit module loads on its own; a wallet that fails to load is dropped instead of failing `listWallets()`.
- Same-account key vectors from upstream's CLI (Testnet), checked in the browser harness.
- USDC: `TESTNET_POOLS` and `withStealthBridgePools(deployments)` add StealthBridge's Testnet USDC pool (`CAUNYGM7…`) to upstream's manifest; `PERSONAL_SHIELDED_POOL.stealthbridgePools` pins it, and the lock check covers `stealthbridgePools`.

### Changed

- The Personal rail pins the redeployed Testnet pools of upstream `95f1e45` (cli-v0.5.0, ceremony keys).
- `validFeatureReadiness` ignores feature keys it does not know; known keys stay required and strictly checked.

## 0.4.0-next.0 (unreleased)

Not published; the owner publishes prereleases under the `next` dist-tag. Breaking: the SDK now serves the confidential payment flow only (workspace CLAUDE.md, 2026-11-30 reset).

### Changed

- `assertRailEnabled(rail, network)` takes the network. The Personal shielded-pool rail is allowed on Testnet and refused on mainnet; the Business rail is refused on both (not built). `railEnabled` reports the same without throwing. `PERSONAL_SHIELDED_POOL.release` / `BUSINESS_CONFIDENTIAL_TOKEN.release` replace `verdict`.
- The shielded-transfer disclosure model marks the sender public: in Phase 1 the connected wallet submits the pool transaction.
- `validFeatureReadiness` reads schema 2: `account_beneficiaries`, `relay`, `private_payments` (`"testnet"` or `"unavailable"`).
- Readiness accepts `database: "schema-behind"` (always degraded).
- `strkeyPayload` and `isContractAddress` moved to the StrKey helpers.

### Removed

Custom smart accounts and public payments (`smart-accounts`, `smart-account-payments`, `smart-account-kit`, `payment-requests`, `TESTNET_CONTRACTS`), corridors and batch planning, settlement and settlement lifecycle, platform fees and catalogues, governance, observer, contract-observation and upgrade readers, encrypted drafts, payment instructions, private review commitments, the v1 privacy-rail evaluator, `preparePrivateTransfer`, and the client methods `capabilities`, `corridors*`, `corridor*`, `contracts`, `governance*`, `observer*`, `smartAccountKit`, `contractObservation`, `platformModules`.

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
