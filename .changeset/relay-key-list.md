---
"@stealthbridge/sdk": patch
---

Relay tokens: the relay's token key is checked against its published list (`GET /v1/relay/keys`) before any token is signed with it. A key that isn't listed is refused with `RELAY_UNAVAILABLE`. New option `keysUrl`; by default it sits next to `keyUrl`.
