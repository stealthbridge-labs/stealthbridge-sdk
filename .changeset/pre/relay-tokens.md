---
"@stealthbridge/sdk": minor
---

Anonymous relay tokens. The hidden-sender relay and the account relay take one blind-signed, single-use token per payment instead of the signed-in session, so StealthBridge can't tell which user a payment came from.

- **New:** `createRelayTokens({ keyUrl, issueUrl })` in `@stealthbridge/sdk/private`, with `refill()`, `available()` and `take()`, and the error code `RELAY_TOKENS_EMPTY`.
- **Breaking:** pass `relayTokens` to `createPrivateClient` to use `relayUrl` or `accountRelayUrl`, and point both at the backend itself, not at a signed-in route of your app. Requests to them no longer carry cookies.
- **Breaking:** `accountRelay(url, { tokens, fetch? })`; the second argument used to be `fetch`.
- **Dependency:** `@cloudflare/blindrsa-ts` 0.4.6 (RFC 9474 blind RSA), pinned exactly and loaded only when tokens are fetched.
