# Security policy

## Scope

This repository holds the published TypeScript package. StealthBridge runs on **Stellar Testnet with test assets only**. The shielded pool it uses is unaudited and has a single-party trusted setup; see the [privacy model](https://github.com/stealthbridge-labs/stealthbridge-contracts/blob/main/PRIVACY-MODEL.md). Never use real funds, mainnet keys, real customer data or production secrets with it.

## Reporting a vulnerability

Do not open a public issue. Use GitHub private vulnerability reporting (**Security → Report a vulnerability**) on this repository, or contact the maintainers privately. Include the affected component, reproduction steps or a test vector, the expected and observed security property, and the impact. Do not include private keys, customer data or exploits against live networks.

## Commitments

- Secrets, shielded keys, notes, witnesses and proofs stay on the device. No server-only code in browser exports.
- Runtime dependencies are pinned and integrity-checked; a new one needs review.
- Prereleases go to npm under the `next` dist-tag; the owner publishes.
- Mainnet and real-money movement stay off until an audited pool, a multi-party trusted setup, an independent audit and an explicit owner decision.
