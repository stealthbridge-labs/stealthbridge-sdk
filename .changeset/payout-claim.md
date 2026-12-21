---
"@stealthbridge/sdk": patch
---

Payouts: `payPayout` claims the payout for this device before paying, so the same approver on two devices can't pay it twice. The second device gets `PAYOUT_BEING_PAID` (new error code). New `PayoutsClient.claim`. Needs a backend that has the `claim` action.
