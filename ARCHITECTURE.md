# Architecture

A dependency-free TypeScript ESM package (`src/`, built to `dist/`), tested in Node, an isolated TypeScript consumer and a Next.js App Router consumer installed from the packed tarball.

```mermaid
flowchart TB
  subgraph D["User's device (browser)"]
    subgraph PV["@stealthbridge/sdk/private"]
      C["client.ts<br/>shield, send, sync, withdraw, receipts"]:::device
      WL["wallets.ts<br/>any Stellar wallet"]:::device
      KS["sep53.ts, device-key.ts, keystore.ts, backup.ts<br/>shielded keys and their backup"]:::device
      VU["verified-upstream.ts<br/>checks every engine file's hash"]:::device
      RP["rpc-pool.ts, pool-code.ts<br/>RPC failover, pool code check"]:::device
    end
    PK["@stealthbridge/sdk/passkey<br/>account.ts, webauthn.ts, auth.ts"]:::device
    U["stellar-private-payments 0.5.0 (upstream)<br/>prover and storage workers: proofs, notes"]:::device
  end
  L["Stellar Testnet pools"]:::public
  H["Pool history service<br/>public events older than ~7 days"]:::server
  B["StealthBridge relay (optional):<br/>gets an anonymous token, the transaction<br/>and its proof; no session, keys or notes"]:::server
  WL -->|"signMessage derives keys"| KS
  PK -->|"PRF derives keys"| KS
  KS --> C
  VU --> U
  C --> U
  C --> RP
  RP -->|"read events, submit"| L
  C -->|"rebuild old history"| H
  C -->|"hide the sender"| B
  classDef device fill:#80f6db,stroke:#031419,color:#031419
  classDef public fill:#ffd9a0,stroke:#031419,color:#031419
  classDef server fill:#dfe9ec,stroke:#031419,color:#031419
```

Green stays on the user's device: keys, notes, witnesses and proving. Orange is public on Stellar. Grey is a StealthBridge server. The main entry `@stealthbridge/sdk` (not drawn) is the read-only backend client and validators; it never signs or proves.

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
| `passkey/` | `@stealthbridge/sdk/passkey`: create, restore, use and rotate the `personal-passkey-v1` account |
| `generated/api-wire.ts` | Types generated from the mirrored OpenAPI |

## Phase 1 additions

- **Signer interface** (`signTransaction`, `signAuthEntry`, `signMessage`) over Stellar Wallets Kit with every module, plus a capability check: SEP-53 `signMessage` derives shielded keys the upstream way; wallets without it get a device-held key with an encrypted backup.
- **`@stealthbridge/sdk/private`**: a browser entry wrapping the pinned upstream client `stellar-private-payments@0.5.0` (optional peer dependency, integrity and SLSA provenance recorded in the contracts lock): wallets through Stellar Wallets Kit 2.8.0, shielded keys from a SEP-53 signature or a device-held key, shield, send, scan, withdraw, receipts, encrypted key backup, typed errors and proof progress events. Same code path for the app and for fintechs.

## Proving and cross-origin isolation

Proofs run in upstream's prover Web Worker. Upstream 0.5.0 proves on several threads only when the page is cross-origin isolated (`crossOriginIsolated === true` and `SharedArrayBuffer`); otherwise it uses its single-threaded worker. `proverEnvironment()` reports what upstream will pick before connecting, `client.proverInfo()` what it picked.

Measured with `tests/browser/run.mjs` (Chromium headless, Intel i5-8365U, 8 threads, local quickstart with the pinned contracts, 2026-12-05). Proof generation time; peak memory of the whole browser:

| Page header | Prover | Shield | Private send | Withdraw | Peak memory | Popup wallet reply | Wallet iframe | Cross-origin image without CORP |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| none | serial | 10.4 s | 6.6 s | 7.1 s | ~610 MiB | works | loads | loads |
| `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp` | 8 threads | 3.5 s | 3.7 s | 4.5 s | ~730 MiB | **broken** (`window.opener` is null) | **blocked** | **blocked** |
| `Document-Isolation-Policy: isolate-and-require-corp` | 8 threads | 4.6 s | 3.3 s | 4.5 s | ~740 MiB | works | loads | **blocked** |
| `Document-Isolation-Policy: isolate-and-credentialless` | 8 threads | 4.7 s | 3.3 s | 4.6 s | ~740 MiB | works | loads | loads |

On Testnet (same machine, serial, public RPC, 2026-12-05): shield 18.1 s, private send 8.1 s, withdraw 7.8 s of proving; 19–31 s per operation end to end.

Decision: **never send COOP/COEP.** It breaks wallets that answer through a popup (Albedo, xBull web) and wallet iframes (WalletConnect). Send `PROVER_ISOLATION_HEADERS`, i.e. `Document-Isolation-Policy: isolate-and-credentialless`, on the HTML document that hosts private payments. It isolates the page without touching popups, and `credentialless` keeps cross-origin images and scripts without a CORP header (wallet icons) loading, sent without cookies. Supported by Chromium 137+ on desktop and current Chrome for Android and Samsung Internet; Safari and Firefox ignore it and prove serially, which still works.

### Slow devices and the 30 s limit

Measured 2026-12-05 with `run.mjs --profiles mobile` (412x915 touch viewport) on the same laptop. DevTools CPU throttling (4x/6x) is **not** a usable phone proxy: Chromium refuses it on workers ("Operation is only supported for pages, not workers"), so the prover runs at full speed (4x: shield 8.8 s, send 12.2 s, withdraw 9.3 s of proving, no slower than unthrottled). The whole browser was instead limited with a cgroup CPU quota:

| CPU quota (whole browser) | Page header | Prover | Shield | Private send | Withdraw | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 100% of one core | none | serial | 12.3 s | 8.9 s | 11.6 s | all confirmed |
| 100% of one core | DIP credentialless | 8 threads on one core | 19.6 s | 15.9 s | 19.9 s | all confirmed, slower than serial |
| 50% of one core | none | serial | 16.3 s | 15.3 s | 20.6 s | all confirmed |
| 50% of one core | DIP credentialless | threaded, then serial after the retry | — | — | — | `PROOF_FAILED` (over 30 s), nothing sent |
| 25% of one core | either | — | — | — | — | `PROOF_FAILED` (over 30 s), nothing sent |

Peak memory under the quota was 1.1–1.3 GiB for the whole browser. Reading: a phone with one free core about as fast as this laptop's proves well inside 30 s; at half that speed serial proving still fits (about 20 s) but more threads than free cores hurt; at a quarter, no mode fits upstream's fixed 30 s. Threads only help when the cores are actually free. Confirm on a real mid-range Android phone before tuning `proverThreads`.

Limits: upstream gives each proof 30 s (`PROVE_TIMEOUT_MS`) and some storage reads 1 s, neither configurable. The SDK pauses background sync during an operation and retries once when nothing can have left the device (before proving, or on the threaded prover, which upstream then swaps for its serial one). A device still too slow gets `PROOF_FAILED` and nothing is submitted.

Proving, keys and notes live on the device. The backend is only for accounts, organisations, recipient checks, transaction status and the event archive.
