---
"@stealthbridge/sdk": minor
---

Private payments and passkey accounts: key handling review and hardening (C3, #49). Existing keys, devices and backup files keep working.

**Changed**

- Key backups (`backupKeys`, `backupPasskeyKeys`) are written in format version 2: Argon2id (64 MiB, 3 passes, 4 lanes; RFC 9106's second recommended option) and AES-256-GCM, with the format version, network passphrase, purpose (`wallet-keys` / `passkey-account-keys`) and every parameter authenticated. The passphrase is NFC-normalised. Making or opening a backup now takes about a second on a laptop (a few seconds on a phone).
- Restoring reads version 1 (PBKDF2) files as before. A version 2 file for another network is refused; the passkey restore paths accept only passkey-account backups.
- New runtime dependency: `@noble/hashes` 2.5.0 (Argon2id, pure JavaScript, pinned exactly).

**Fixed**

- Secret byte arrays (device seed, note database key, backup plaintext, Argon2id output) are wiped after use; the note database key is no longer kept for the session after the database opens.
- A backup whose decrypted content fails to parse no longer surfaces the parser's message (which quotes the text).

**Docs**

- PRIVACY-MODEL.md "Key handling": SEP-53 derivation path (upstream's exact strings), device-key storage and what it does and doesn't protect against, passkey PRF salt and HKDF context, the backup format with measured costs, wiping limits, and test vectors checked by the tests.
