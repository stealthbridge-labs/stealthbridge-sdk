---
"@stealthbridge/sdk": minor
---

Private payments in Node.js: `@stealthbridge/sdk/private/node` runs the same client on Node 22 or later, with proving in worker threads and the keys in one encrypted file (mode 0600). Every file of the proving client is still checked against the pinned hashes before it runs.
