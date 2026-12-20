---
"@stealthbridge/sdk": minor
---

New entry `@stealthbridge/sdk/anchor`: local money in and out through a SEP-24 anchor on Testnet, with `client.walletSigner()` to sign for it. It checks the anchor's sign-in request before the wallet sees it, pays only the amount the user was shown, and never pays a withdrawal twice. New error codes `ANCHOR_UNAVAILABLE` and `ANCHOR_UNTRUSTED`.
