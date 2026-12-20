---
"@stealthbridge/sdk": patch
---

A lost connection no longer leads to paying twice. Each payment is written down on the device before it is sent. If its result isn't seen, the call throws `PaymentUnconfirmedError` (`PAYMENT_UNCONFIRMED`) with the transaction hash, `checkPayment(txHash)` says what became of it, and no other payment starts until that is known.

- `restoreKeys` refuses to replace a private key that isn't backed up and may hold money.
- A wallet that fails to sign once (`WALLET_FAILED`) no longer opens a different, empty private balance.
- Cash-out can't pay the partner twice from two tabs, and uses Stellar's clock instead of the device's.
- Passkey and treasury deposits check that the approval matches the request exactly.
