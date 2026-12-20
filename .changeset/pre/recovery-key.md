---
"@stealthbridge/sdk": minor
---

A dedicated recovery key for passkey accounts, so the account isn't linked on the ledger to the user's everyday wallet and a user without a wallet can have one. In `@stealthbridge/sdk/passkey`:

- `createRecoveryKey(passphrase)` makes the key and returns it only as an encrypted backup file, plus a signer to pass as `guardian`. `openRecoveryKey(file, passphrase)` opens it again to replace a lost passkey. The signer refuses anything but its own account's approvals, on Testnet.
- `activateRecoveryKey(address, { rpc })` creates the key's account on Testnet through Friendbot.
- `PasskeyAccount.signInIdentity()`: a key that only signs in to an app, the same on every device, for users without a wallet.
- `replacePasskey({}, { guardian, backup, rpc })` takes the account from the key backup file, so a user on a new device doesn't have to know its address.
