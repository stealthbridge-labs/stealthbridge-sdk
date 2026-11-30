# Contributing

Thanks for helping. Read the [roadmap](ROADMAP.md) and the [privacy model](https://github.com/stealthbridge-labs/stealthbridge-contracts/blob/main/PRIVACY-MODEL.md) first: StealthBridge is private stablecoin payments on Stellar, and work that does not move a private payment forward is not a priority.

## Checks

Run the full gate before you push; `main` deploys automatically.

```bash
npm ci --ignore-scripts
npm run verify
```

## Rules

- Secrets, shielded keys, notes, witnesses and proofs stay on the device. No server-only code in browser exports.
- Runtime dependencies are pinned and integrity-checked; a new one needs review.
- Prereleases go to npm under the `next` dist-tag; the owner publishes.
- One concern per commit, with real tests. A fix for a finding comes with a regression test that fails on the old code where practical.
- Conventional Commits (`feat(scope):`, `fix(scope):`, `security(scope):`), explaining why.
- Never commit secrets, `.env` files, keys, notes, witnesses or customer data.
- Keep error codes stable: append new variants, never renumber.

See also the [Code of Conduct](CODE_OF_CONDUCT.md).
