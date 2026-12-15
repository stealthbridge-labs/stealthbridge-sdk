---
"@stealthbridge/sdk": patch
---

Private payments: two tabs (or two concurrent calls) using a fresh device at once could each create the key that seals device secrets, leaving one secret sealed under a key that was then overwritten and unreadable (with it, the notes it protects). The key is now created once per store; `IndexedDbKeyStore` writes it atomically (`putIfAbsent`, optional on custom `KeyStore`s) (C3, #49).
