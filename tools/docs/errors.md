---
title: Errors
---

# Errors

Every failure from the private, passkey, business and treasury entries is a `PrivateError` with one of these codes. Codes are stable: handle them, not the message. New codes may be added, so keep a default.

Unless the table says otherwise, nothing was sent. A payment that failed after the `submitting` progress event may still have gone through: check the balance before trying again.

| Code | When | What to tell the user |
| --- | --- | --- |
| `WALLET_REJECTED` | The user declined in the wallet. | You declined in your wallet. Nothing was sent. |
| `UNSUPPORTED_WALLET` | The wallet can't do this step, for example sign a Soroban authorisation. | This wallet can't do that. Try another Stellar wallet. |
| `INSUFFICIENT_BALANCE` | The private or public balance doesn't cover the amount and the fee. | Your balance isn't enough for this amount and the fee. |
| `POOL_REFUSED` | The pool rejected the transaction: a limit, paused deposits, or state that changed meanwhile. | The private pool refused this. Try again. |
| `PROOF_FAILED` | The proof couldn't be made on this device, or took longer than 30 seconds. | The privacy proof couldn't be made on this device. Nothing was sent. |
| `NETWORK` | Stellar didn't answer, or a transaction's result wasn't seen. After `submitting`, the payment may have gone through. | Stellar didn't answer. Check your balance before trying again. |
| `KEYS_MISSING` | No wallet is connected, or this device has no keys for the account. | Open your private balance first. |
| `INVALID_INPUT` | A wrong address, amount, passphrase, file or setting. The message says which. | Show the error's message. |
| `MAINNET_BLOCKED` | A mainnet passphrase or network was given. | Private payments run on Stellar Testnet only. |
| `HISTORY_UNAVAILABLE` | The device needs pool history older than the RPC keeps, and no history service answered. | Payment history isn't available right now. Try again later. |
| `HISTORY_MISMATCH` | The pool history received doesn't match what the pool published on chain. | The payment history couldn't be verified, so your balance is paused here. Your funds are unaffected. |
| `RELAY_UNAVAILABLE` | `hideSender`: no relay is configured, or it didn't answer. | Your address can't be hidden right now. Nothing was sent. |
| `RELAY_REFUSED` | `hideSender`: the relay refused this transaction. | The relay refused this payment. Nothing was sent. |
| `RELAY_RATE_LIMITED` | `hideSender`: the relay is busy or at its daily limit. | The relay is busy. Nothing was sent. Try again later. |
| `RELAY_TOKENS_EMPTY` | `hideSender`: this device has no relay tokens. Call `refill()` while signed in. | Nothing was sent. Try again in a minute. |
| `NO_PREVIOUS_DEPLOYMENT` | `moveToCurrentPool` with no previous pool configured for that asset. | There's nothing to move. |
| `MOVE_INCOMPLETE` | `moveToCurrentPool`: the withdrawal confirmed, the deposit didn't. See `MoveIncompleteError`. | Your money is in your public balance. Add it privately again. |
| `PASSKEY_UNAVAILABLE` | Passkeys don't work here, or the device didn't verify the user. | Your passkey couldn't be used here. Nothing was sent. |
| `PASSKEY_REJECTED` | The passkey prompt was closed or timed out. | The passkey prompt was closed. Nothing was sent. |
| `BACKUP_REQUIRED` | The account's private keys exist only on this device and were never backed up. | Save your encrypted backup first. |
| `ACCOUNT_MISMATCH` | The passkey or the account on the network isn't the expected one. | This passkey doesn't match your account. Nothing was sent. |
| `ACCOUNT_NOT_FOUND` | No passkey account was found for this passkey. | Enter your account's address to find it. |
| `ARTIFACT_MISMATCH` | A file of the proving client doesn't match its pinned hash. It wasn't run. | This page received a version we didn't check, so it wasn't started. Nothing was sent. |
| `POOL_CODE_MISMATCH` | A pool doesn't run the pinned code, or isn't in the lock. | Private payments are paused: the pool isn't the version we checked. |
| `NOT_A_SIGNER` | Treasury: this person or passkey isn't a current member. | You can't approve this request. |
| `APPROVALS_MISSING` | Treasury: fewer approvals than the threshold. | More approvals are needed. |
| `PROPOSAL_EXPIRED` | Treasury: the request's expiry ledger has passed. | This request expired. Make a new one. |
| `PAYMENT_UNCONFIRMED` | It was submitted, but no result was seen (`PaymentUnconfirmedError`). It may still go through: use `checkPayment(txHash)`, don't pay again. | Your payment isn't confirmed yet. Don't pay again until you've checked. |
| `WALLET_FAILED` | The wallet failed to sign the message that makes the private keys. No other keys were used. | Your wallet didn't answer. Try again. |
| `ALREADY_DONE` | The ledger shows this was already carried out. | This is already done. |
| `PAYOUT_NOT_PAYABLE` | The payout isn't approved, or someone else approved it. | This payout can't be paid from here. |
| `PAYOUT_BEING_PAID` | Another device of the same approver claimed this payout less than ten minutes ago. | This payout is already being paid from another device. |
| `PAYOUT_UNCERTAIN` | An earlier try may have reached the network. | This may already be paid. Check your private balance first. |
| `ANCHOR_UNAVAILABLE` | The anchor isn't turned on, didn't answer or refused. The message says which. | The anchor isn't available right now. Nothing was paid. |
| `ANCHOR_UNTRUSTED` | The anchor's sign-in request or payment details are unsafe or not what the user chose. | The anchor asked for something unexpected, so nothing was signed or paid. |
| `SERVICE` | StealthBridge's service refused or didn't answer. See `BusinessApiError.status`. | Show the error's message. |
