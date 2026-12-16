---
"@stealthbridge/sdk": minor
---

Private payments: before the first proof in a session, check that every configured pool (and the previous deployment's) still runs the code the privacy lock pins, in one `getLedgerEntries` call through the RPC failover pool. A mismatch, a missing instance or a pool the lock doesn't know refuses with the new `POOL_CODE_MISMATCH` code; nothing is proved or sent. Archived instances are a warning (`poolCodeStatus()`). New option `poolCode` (contract id → WASM sha256) for integrators' own pools; `false` skips the check (tests and local networks only).
