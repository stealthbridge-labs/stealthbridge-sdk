# Roadmap

StealthBridge answers one question: can a person send a stablecoin across borders on Stellar so that the public ledger does not reveal the sender, the recipient or the amount? Work that does not move toward yes is not a priority. The full plan lives in the workspace `EXECUTION_PLAN.md`; this file is the sdk slice.

| Phase | Outcome |
| --- | --- |
| 0 Reset | Off-vision code removed, Testnet privacy rail unblocked (mainnet still NO_GO), docs consolidated, CI green |
| 1 Private transfer on Testnet | Shield, private send, receive, withdraw and receipts with any Stellar wallet, each step with a real Testnet transaction hash |
| 1b Seedless onboarding | OpenZeppelin passkey accounts authorise pool deposits through a narrowly scoped relay |
| 2 Business | Organisations, roles, maker-checker before a private send is proven, batch, auditor disclosure |
| 3 SDK for fintechs | The same code path as the app, with typed errors, docs and examples |
| 4 Cash-out | SEP-24/SEP-31 anchor withdrawal on Testnet |
| 5 Before mainnet | Audited pool, multi-party trusted setup, independent audit, compliance policy, owner decision |

After Phase 1: a fresh, unlinked pool sender so the paying address is no longer public (evaluate OpenZeppelin Relayer channel accounts and sponsored reserves first).

## This repository

- Phase 0: remove off-vision modules; network-scoped rail gate (done).
- Phase 1: one signer interface over Stellar Wallets Kit with SEP-53 capability detection and a device-key fallback; @stealthbridge/sdk/private wrapping the pinned upstream client (shield, send, scan, withdraw, typed errors, progress events); browser proving measured before UI is built on it.
- Phase 1b: passkey PRF design spike, then OZ passkey onboarding.
- Phase 3: the same code path packaged for fintechs, with docs and examples.

Done means a real Testnet transaction hash for each step, reproducible from a clean checkout, with tests.
