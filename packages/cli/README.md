# @stealthbridge/cli

Private stablecoin payments on Stellar from the command line. **Testnet only, no real money.** Node.js 22 or later. Same version number as [`@stealthbridge/sdk`](https://www.npmjs.com/package/@stealthbridge/sdk).

## Five minutes

```bash
npm install -g @stealthbridge/cli        # about 130 MB: it includes the proving files

stealthbridge keys create --fund         # asks for a passphrase; makes an account with test XLM
stealthbridge keys backup ~/stealthbridge-backup.json
stealthbridge shield 10                  # public: adds 10 XLM to your private balance
stealthbridge keys address               # your private address, to give to someone
stealthbridge send sbz1:… 2              # private: who you paid and how much
stealthbridge balance
stealthbridge withdraw G… 1              # public: back to a Stellar account
```

The first command that needs your balance reads the pool's history, which can take a minute.

## Scripts

`--json` prints one JSON object on stdout; progress always goes to stderr. Set the passphrase in `STEALTHBRIDGE_PASSPHRASE`. There is no flag for it, because flags end up in shell history.

| Exit code | Meaning |
| --- | --- |
| 0 | Done. For a payment: Stellar confirmed it. |
| 1 | Failed. Nothing was sent. |
| 2 | Wrong usage. Nothing was done. |
| 3 | A payment failed after it was submitted, so it may have gone through. Run `stealthbridge balance` before trying again. |

`stealthbridge history check` and `stealthbridge lock check` are useful in monitoring: is the pool history service up to date, and do the pools still run the reviewed code?

The history check waits up to 15 seconds. Exit 0 requires a ready response with a positive archive tip and a nonnegative ledger lag. Unknown progress returns exit 1. In JSON output, missing or invalid counts are `null`.

## What is private

- `send` hides the recipient and the amount. Your account pays the network fee, so anyone can see that it used the pool.
- `shield`, `withdraw` and `--register` are public.
- Keys stay in `~/.stealthbridge/keys.json` (or `--dir`), encrypted with your passphrase and readable only by your user. Lose the file and its backup, or the passphrase, and the money is gone.
