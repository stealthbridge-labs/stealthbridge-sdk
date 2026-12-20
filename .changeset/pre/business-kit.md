---
"@stealthbridge/sdk": minor
---

Business payouts, the treasury account and payment proofs (Testnet).

- **New `@stealthbridge/sdk/business`:** `createPayoutsClient` (ask, approve, reject, cancel), `payPayout` (the approver pays privately from their own browser; a retry after a crash never pays twice), and `createDisclosure` / `readDisclosure` for showing chosen payments to an auditor.
- **New `@stealthbridge/sdk/treasury`:** read a team's treasury account, propose a deposit or a member change, collect approvals from passkeys and wallets without a server, and carry it out.
- **New in `PrivateClient`:** `provePayments` and `verifyPaymentProof` (upstream's selective disclosure, for payments you received), and `prepareDepositFrom` (a deposit into your private balance that a treasury pays).
- **Organisation clients:** `changeTeam`, `mayChange`, and invitation links in `submitTeamInviteAction`, which now returns the created or joined link. Organisations can be `active`.
- **New error codes:** `NOT_A_SIGNER`, `APPROVALS_MISSING`, `PROPOSAL_EXPIRED`, `ALREADY_DONE`, `PAYOUT_NOT_PAYABLE`, `PAYOUT_UNCERTAIN`, `SERVICE`.
