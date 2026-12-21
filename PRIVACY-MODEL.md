# Privacy model (SDK)

The canonical model is in the contracts repository: [PRIVACY-MODEL.md](https://github.com/stealthbridge-labs/stealthbridge-contracts/blob/main/PRIVACY-MODEL.md). The SDK carries the same facts as data, `disclosureFor(rail, operation)`, so apps render receipts and copy from one source.

SDK rules:

- Shielded keys, notes, witnesses and proofs are created and kept on the device. No SDK call sends them to a server.
- `assertRailEnabled` takes the network. Mainnet is refused until the canonical lock records GO; there is no override.
- A private send never falls back to a public payment.
- Status ("sent", "confirmed") comes from observed chain state (`client.transaction`), never from a client assertion.

## Integrity of the proving code

The upstream client (stellar-private-payments 0.5.0: about 13 MB of JavaScript, WebAssembly and workers, plus circuits) sees every witness: amounts, notes and spending keys. If a served file were swapped (a compromised host or CDN, a bad deploy, a dependency swap), a malicious prover could leak them. Upstream checks circuit files against `circuits.json`, but `circuits.json`, the client and its workers came from the same origin.

**What the SDK verifies** (with `upstreamBaseUrl`, `src/private/verified-upstream.ts`):

- The manifest `UPSTREAM_ARTIFACTS` (`src/private/upstream-artifacts.ts`) holds the sha256 and size of every loadable file of the pinned package: `js/index.js`, the wasm-bindgen glue and its WebAssembly, the storage, serial prover and threaded prover workers with their WebAssembly, the wasm-bindgen-rayon helper, `circuits.json` and every circuit graph, r1cs and proving key. `scripts/upstream-artifacts.mjs` generates it from the npm tarball after checking the tarball against the sha512 integrity in the privacy lock; `tests/upstream-artifacts.test.mjs` fails if it drifts from the lock (npm integrity, the `circuits.json` git blob and commit, the circuit artifact hashes).
- The entry module, glue, WebAssembly and worker code are fetched by the SDK, hashed with WebCrypto and compared with the manifest before anything runs. The SDK links them through Blob URLs of the verified bytes (it rewrites the four relative specifiers in `js/index.js`, each must appear exactly as at 0.5.0), passes the verified WebAssembly bytes to `init`, and starts every worker from a bootstrap that imports verified code. No upstream code is loaded from the server by URL.
- Circuits: upstream's prover worker fetches them itself. The worker bootstrap wraps the worker's `fetch`, so every response under the circuits URL is hashed and compared with the manifest before upstream reads it. The circuit lock handed to upstream is the pinned `circuits.json`; a different `circuitLock` is refused.
- Any mismatch is `ARTIFACT_MISMATCH`. Code and WebAssembly are checked before the wallet is asked for anything. A circuit file is refused when the prover loads it at connect, before any shielded key is derived, any proof is built or any transaction is signed or sent.
- Verified code is cached in Cache Storage (`stealthbridge-verified-artifacts-v1`) under its sha256 and re-hashed on every read; a cached entry that doesn't match is dropped. Upstream caches circuit files itself (`stellar-circuits-v1`) and re-checks them against the pinned lock on every load.

**What is not verified:**

- `circuitsBaseUrl`, `circuitLock` and `loadUpstream` without `upstreamBaseUrl`: the caller loads upstream and the SDK checks nothing.
- Upstream's decompressed proving keys in Cache Storage are checked by upstream when loaded, not by the SDK.
- Stellar Wallets Kit and wallet code, which never see witnesses.

**Residual trust:** the app's origin still serves the SDK itself (inside the app's bundle) and the Content-Security-Policy header. A compromised origin or deploy could serve an SDK without these checks, so this protects against swapped static files, a CDN or cache serving other bytes for the upstream client, and a dependency swap after the pin, but not against a compromised app build. Closing that needs the code to be checked by something the origin doesn't serve: a signed, reproducible release the browser checks before running it (for example a browser extension or an installed app that pins the release hash), or Web Package / isolated web app signing as browsers support it. Not built.

## History request metadata

The SDK gives the upstream client the public deployment, RPC and optional history service configuration, not the user's wallet or note IDs as history filters. `backgroundSync()` and `sync()` are called without user-specific filter arguments. The SDK's follow-up `getLatestLedger` request has empty parameters. Note matching and receipt generation use local storage and the account's local note scan.

`tests/private-history.test.mjs` compares the SDK boundary and its direct RPC request for two fresh wallets with different local notes. This does **not** prove that every request emitted inside the pinned upstream WASM is identical: an upstream network trace, devices with different sync cursors, IP/timing metadata, and provider retention still require independent review. Do not interpret this test as a guarantee that history requests cannot be correlated.

## Relay tokens

The relay that hides the sender, and the one that pays a passkey account's fees, take one anonymous token per payment instead of the signed-in session (`src/private/relay-tokens.ts`).

- **How:** blind signatures, RFC 9474 RSABSSA-SHA384-PSS-Deterministic with a 2048-bit key. The device picks 32 random bytes per token, has them signed blinded while the user is signed in, unblinds and checks the signature itself. Library: `@cloudflare/blindrsa-ts` 0.4.6, pinned exactly, loaded on the first refill. We know of no independent audit of it.
- **The server learns when issuing:** which account asked, its IP address, and blinded values that say nothing about the tokens. **When one is spent:** the transaction, the time and the device's IP address. Not which account it was.
- **What can still link the two:** timing and IP address, if a token is spent right after it was fetched or from the same address. So tokens are fetched ahead of time, when the app opens, always as a full batch and only when fewer than half are left: a request says nothing about a payment just made. The crowd a token hides in is everyone who was issued tokens under the same weekly key; few users means a small crowd.
- **One key for everyone:** the key is read without the session, so the server can't tell who is asking, and a signature that doesn't match it is refused. Every key in use is also published, the same for everyone, at `GET /v1/relay/keys`, and the SDK refuses a key that isn't on that list. The list comes from the same server, so this helps only if someone else also watches it: a dishonest or compromised server that gave someone a key of their own would have to publish that key too, where it can be seen. The tokens protect against our stored records and logs; against a dishonest operator they protect only as far as the published list is watched.
- **On the device:** tokens are sealed like other secrets, removed before they are sent, and never appear in errors or events. No tokens means `RELAY_TOKENS_EMPTY`; the SDK never falls back to the session or to the user's own address.

## Key handling

What the SDK does with shielded keys and the secrets behind them, at 0.4.0 (C3, sdk#49). Tests: `tests/private-keystore.test.mjs` (wrapping key), `tests/private-key-handling.test.mjs` (backup format, wiping), `tests/key-handling-vectors.test.mjs` (the vectors below), `tests/no-secret-leaks.test.mjs` (no secret in any output), `tests/passkey-key-independence.test.mjs` (passkey keys never come from public data), `tests/private-key-vectors.test.mjs` (upstream CLI vectors).

### 1. Shielded keys from a SEP-53 wallet

Upstream (stellar-private-payments 0.5.0, commit `95f1e45`, `sdk/native/src/zk/encryption.rs`) derives every shielded key from **one Ed25519 signature** by the note owner's G… key. The SDK never derives these keys itself: it asks the wallet for that signature, checks it, and hands it to upstream. The domain strings below are upstream's, used unchanged.

1. **Message** (`keyDerivationMessage`, byte-identical to upstream `key_derivation_message`):
   `Privacy Pool Key Derivation [v1] (<kdf_domain, trimmed>) on <network>\n<warning>`, where `<network>` is `Testnet (Test SDF Network ; September 2015)`, `Mainnet (Public Global Stellar Network ; September 2015)`, or the raw passphrase for any other network, and `<warning>` is `WARNING: signing this gives full control of your private funds. Only sign in the Stellar Private Payments app or CLI.` The deployment's `kdf_domain` and the network passphrase are both bound: another network or domain gives other keys.
2. **SEP-53 signature:** the wallet signs `SHA-256("Stellar Signed Message:\n" ‖ UTF-8(message))` with Ed25519 (RFC 8032). Ed25519 is deterministic, so **the same account gives the same signature, hence the same keys, in every SEP-53 wallet** (vector below; it equals the Stellar CLI's `stellar message sign` output).
3. **SDK checks** (`src/private/sep53.ts`, `keySourceFor` in `client.ts`): the wallet's reply is decoded (base64, or hex for Bitget; the decoding that gives 64 bytes wins) and verified against the connected G… key with WebCrypto Ed25519. A reply that doesn't verify, or an answer that the wallet doesn't support it, means the wallet is treated as unable to sign messages (device key, section 2). Any other failure is `WALLET_FAILED` and no other key is used. The source is remembered per account on the device, so one failure can't open a different, empty balance. The verified signature goes to upstream re-encoded as base64, and is held in memory only until upstream asks for it once; it is never stored.
4. **Upstream derivation** (re-verifies with `verify_strict` first):
   - note private key = `SHA-256("privacy-pool/note-key/v1" ‖ sig)` read little-endian and reduced mod the BN254 scalar field; note public key = Poseidon2 of it;
   - encryption key pair = X-Wing (X25519 + ML-KEM-768) `DeriveKeyPair(SHA-256("privacy-pool/encryption-key/v1" ‖ sig))`;
   - ASP membership blinding = `SHA-256("privacy-pool/asp-secret/v1" ‖ 0x00 ‖ network context ‖ 0x00 ‖ sig)` mod BN254.

Anyone who obtains this signature has full spending power over the notes, which is why the warning line is part of the signed text and why the SDK keeps the signature only in memory.

**Open point (owner decision):** when a SEP-53 wallet's `signMessage` fails for a reason other than the user declining, or returns a signature that doesn't verify, the SDK falls back to a device key and reports `keySource: "device-key"`. For an account that used wallet-message keys before, that is a separate, empty shielded identity for this connection: the notes aren't lost (the next connect with a working wallet finds them), but the balance looks empty. Apps must show `keySource`. Refusing instead, when this device has used wallet-message keys for the account, would change behaviour and is not done here.

### 2. Device key (wallets without SEP-53, passkey accounts)

A wallet that can't sign messages (Albedo, Rabet, Ledger, Trezor, or one whose signature doesn't verify) gets a **device key**: a random 32-byte Ed25519 seed (`crypto.getRandomValues`). Its G… address owns the notes and it signs only the key-derivation message of section 1 (the SDK refuses to sign transactions with it). The connected wallet still signs and pays deposits and receives withdrawals. A passkey account uses the same mechanism with a PRF-derived seed (section 3).

**In Node.js** (`@stealthbridge/sdk/private/node`) the same entries live in one file, mode 0600, encrypted as a whole with AES-256-GCM under an Argon2id key from the owner's passphrase (the backup file's cost). Its protection is the passphrase: someone who copies the file can only guess it. While the process runs, anyone who controls it or its user account has the keys.

**Storage** (IndexedDB database `stealthbridge-private`, store `kv`; `src/private/keystore.ts`):

| Item | Stored as | Extractable by script? |
| --- | --- | --- |
| Wrapping key (`wrapping-key`) | AES-256-GCM `CryptoKey`, generated by WebCrypto with `extractable: false`, stored by structured clone | **No**: script can use it to encrypt/decrypt but can't read its bytes |
| Device seed (`secret:device-seed:<wallet address>`) | AES-256-GCM under the wrapping key, random 12-byte IV, the entry name as associated data | Sealed; plaintext only in memory while in use, then wiped |
| Note database key (`secret:db-key`, 32 bytes) | Same | Sealed; handed to upstream when its encrypted database opens, then wiped (upstream copies and wipes its own copy) |
| Receipts (`secret:receipts:<owner>`) | Same | Sealed |
| Ed25519 signing key of the device seed | `CryptoKey` imported with `extractable: false`, memory only, for the session | **No** |
| Passkey account records, backup dates | Plain values (public data only: addresses, public key, credential id) | n/a |

The seed itself must stay exportable in sealed form, or the backup file (section 4) couldn't hold it.

**What this protects against, and what it doesn't:**

- **Other websites:** protected (same-origin policy on IndexedDB).
- **Script running on our origin** (an XSS, a compromised dependency, an extension with page access): **not protected.** It can call the same code, use the wrapping key and decrypt every secret while it runs. Non-extractability only stops it from copying the wrapping key out to use later elsewhere. The defence is keeping foreign script off the origin (strict CSP and verified proving code, "Integrity of the proving code" above).
- **Access to the browser profile on disk** (a stolen unencrypted laptop, malware reading files, a copy of the profile): **not protected by the browser.** Browsers keep a non-extractable key's material inside the profile's IndexedDB files; Chromium and Firefox don't wrap it with an OS keystore as far as we know. Someone with the files can recover the secrets. Full-disk encryption and the OS account are the protection.
- **Clearing site data or losing the device:** the device seed and database key are gone. The backup file (section 4) is the recovery path; for a passkey account with PRF, the passkey recreates the seed.
- **Two tabs opening at once on a fresh device:** both used to be able to create a wrapping key, leaving a secret sealed under a key that was then overwritten (unreadable: the notes would be lost). The key is now created once per store, and `IndexedDbKeyStore` writes it with `add` inside one transaction, so two tabs agree on one key.

**Migration:** none needed. The wrapping key has been generated non-extractable since the module's first release (`41becd2`), and the stored format is unchanged: existing devices keep working as they are.

### 3. Passkey PRF-derived keys

- **PRF input:** `prf.eval.first = SHA-256(UTF-8("stealthbridge/passkey-prf/v1/spp-shielded-keys"))` (`PRF_SALT_LABEL`, `prfSalt()`), fixed, so the same passkey gives the same output on every device it syncs to. Only a 32-byte output counts; capability flags are not trusted (docs/passkey-prf-support.md).
- **Seed:** `HKDF-SHA256(IKM = PRF output, salt = UTF-8("stealthbridge/passkey-account/v1"), info = UTF-8("spp-sep53-ed25519-seed"), L = 32)` (`shieldedSeedFromPrf`, WebCrypto). The seed becomes the device key of section 2, whose signature of the section 1 message gives the shielded keys.
- **Never from on-chain or public data.** The account address (C…) derives from the guardian and `SHA-256(credential id)`; the on-chain signer is the passkey's P-256 public key and credential id; the user handle holds the guardian's or account's public key. None of these is an input to the seed: the only input is the PRF output, an HMAC under a secret that stays inside the authenticator (CTAP `hmac-secret`). `tests/passkey-key-independence.test.mjs` proves it: an authenticator holding the same public key, credential id and user handle but another PRF secret derives other keys and is refused, and no public field run through the same derivation reproduces them. Keep it this way (C10).
- **A replacement passkey** (guardian rotation) never re-derives keys: they stay device-held and need the backup file.
- **Without PRF** the seed is random (section 2) and a backup is required before the account is deployed.

### Passkey accounts: what is public, and the recovery key

A passkey account adds these to the public ledger: its address (`C…`), its passkey's public key, its guardian's address, its limits, when it was created, and every deposit it makes with the amount. It never reveals the shielded address, private payments, or which withdrawal belongs to it.

**The guardian is public and permanent.** It is set when the account is created and can only replace the passkey. If it is the user's everyday wallet, anyone can link the account to everything that wallet has done. `createRecoveryKey` makes a separate key instead, used for nothing else. The trade-off: no link to the wallet, but the user must keep the key's file and passphrase, because without them a lost passkey can't be replaced.

- **Where the recovery key is:** only in its encrypted file (the format below, purpose `recovery-key`). It is never stored on the device. While open, it is a non-extractable key that signs only Testnet contract authorisations and a passkey replacement from its own account.
- **Its account must exist on Stellar.** On Testnet `activateRecoveryKey` asks Friendbot to create it. Friendbot sees the address and the device's IP address.
- **Known risk:** whoever holds the guardian can put in their own passkey and then deposit up to the daily limit, with no delay. This goes to the independent review (#51).

**Signing in without a wallet:** `signInIdentity()` gives a key used only to sign in to an app. It is derived one-way from the account's seed (HKDF-SHA256, salt `stealthbridge/sign-in/v1`, info `sep53-ed25519-seed`), so a server that knows it can't work out the shielded address, the account or the recovery key.

### 4. Backup file

`backupKeys` (private client) and `backupPasskeyKeys` write **version 2**; both restore paths read versions 1 and 2.

```json
{ "kind": "stealthbridge-shielded-keys", "version": 2,
  "network": "<network passphrase>", "purpose": "wallet-keys" | "passkey-account-keys" | "recovery-key",
  "kdf": { "name": "argon2id", "version": 19, "memoryKiB": 65536, "iterations": 3, "parallelism": 4, "salt": "<16 random bytes, base64>" },
  "cipher": { "name": "AES-GCM", "iv": "<12 random bytes, base64>" },
  "ciphertext": "<base64>" }
```

- **KDF:** Argon2id (RFC 9106, version 0x13), memory 64 MiB (65,536 KiB), 3 passes, 4 lanes, 16-byte random salt, 32-byte output. These are RFC 9106 section 4's second recommended option (for memory-constrained environments). The passphrase (at least 12 characters) is NFC-normalised first, so the same passphrase typed on macOS (NFD input) and elsewhere opens the file.
- **AEAD:** AES-256-GCM through WebCrypto; the Argon2id output is imported as a non-extractable key and wiped. Associated data = UTF-8 of the JSON array `[kind, version, network, purpose, kdf.name, kdf.version, kdf.memoryKiB, kdf.iterations, kdf.parallelism, kdf.salt, cipher.name, cipher.iv]`, so the format version, the network passphrase, the purpose and every parameter are authenticated: change any of them and decryption fails.
- **Plaintext:** JSON `{ owner, wallet, keySource, deviceSeed?, databaseKey, createdAt }` (seed and database key base64).
- **Reading:** version 2 files must name the client's network (`INVALID_INPUT` "for another Stellar network" otherwise); the passkey restore paths accept only `passkey-account-keys`; the private client's `restoreKeys` accepts either (a passkey account's keys live under the same names). Cost parameters are accepted only within memory 64–256 MiB, 3–10 passes, 1–8 lanes, so a file can't ask for less than we write or for unbounded memory. **Version 1** (PBKDF2-HMAC-SHA256, 600,000 iterations, AES-256-GCM with the header as associated data, passphrase as typed) still restores; `tests/fixtures/backup-v1.json` is a file written by 0.4.0-next.8 and must keep opening. Nothing writes version 1.
- **Library:** `@noble/hashes` 2.5.0 (`argon2idAsync`, pinned exactly). Pure JavaScript, no WebAssembly (so no extra CSP need), about 18.4 KB minified with its BLAKE2b and helpers (esbuild, browser ESM). **Audit status:** noble-hashes was audited by Cure53 at 1.0.0 (January 2022), but `argon2` was explicitly outside that scope; it is unaudited. Mitigation: the tests check it against the RFC 9106 section 5.3 Argon2id vector and against OpenSSL's Argon2id (`node:crypto` `argon2Sync`, Node 24.7+) at our exact parameters. `hash-wasm` 4.13.0 was the alternative: about 2× faster but WebAssembly and also unaudited.
- **Measured cost** (2026-12-15, Intel Core i5-8365U laptop at 1.6 GHz under load average ~5, `argon2idAsync`, 64 MiB): headless Chromium 156 (Playwright), 5 runs each: t=2/p=1 486–813 ms; **t=3/p=4 771–859 ms (median 792 ms)**; t=4/p=1 916–1222 ms. Same page with Chrome DevTools CPU throttling 4× (Lighthouse's mid-tier mobile proxy): t=3/p=4 2776–2811 ms. Node 26.8.1: t=3/p=4 955–2301 ms (median 1354 ms, async variant on the loaded machine). Method: an esbuild browser bundle of `argon2idAsync` loaded into a blank page, each call timed with `performance.now()`; password 28 bytes, fixed 16-byte salt, 32-byte output.
- **Choice of t=3:** about 0.8 s on a laptop and about 3 s on an emulated mid-range phone, for an action taken once per backup or restore. Checked in Chromium, Firefox and WebKit by `tests/browser/keys.mjs`, together with two tabs racing to create the wrapping key. **Still needs a real device:** the 4× throttle is an emulation; measure on a real mid-range Android phone and an older iPhone in the real-device pass.
- **No lower-memory fallback.** Nothing measured justifies one: 64 MiB is well within a mobile browser tab's memory, and a fallback would weaken every file it wrote. Revisit only if the real-device pass shows the allocation failing; a file is never written below 64 MiB.

### 5. Wiping secrets from memory

Byte arrays holding secrets are overwritten with zeros as soon as they are no longer needed: the device seed after import and sealing, the note database key after the database opens and after a backup or restore, the PRF output after the seed is derived, the Argon2id output after import, the passphrase bytes after hashing, and the backup plaintext after encryption or parsing. Limits, as upstream states for its own keys: JavaScript strings can't be wiped (the passphrase as typed, base64 forms in the backup payload, the wallet's base64 signature, the JWK `d` field WebCrypto returns when the SDK reads a seed's public key), the garbage collector may have copied arrays before they were wiped, and WebCrypto and upstream's WebAssembly hold their own copies. Wiping shortens exposure; it doesn't remove it.

### 6. No secrets in outputs

No SDK error message or cause, console output, progress event, network request or plain stored value contains a secret. `tests/no-secret-leaks.test.mjs` drives connect (SEP-53 wallet, wallet without SEP-53, a failing wallet), backup, restore (right, wrong and tampered files), and the passkey create, open, backup and restore flows with known secret values, and scans every output for them in raw, hex, base64, base64url and Stellar `S…` encodings. Errors from decryption carry no cause; a JSON parse error of a decrypted backup is replaced (V8 quotes the text it failed on).

### Test vectors

Fixed inputs and the outputs the SDK must produce; `tests/key-handling-vectors.test.mjs` reads this block and checks every value. Test-only keys: never fund them on mainnet.

<!-- key-handling-vectors:start -->
```json
{
  "sep53": {
    "kdfDomain": "Nethermind",
    "networkPassphrase": "Test SDF Network ; September 2015",
    "seed": "0101010101010101010101010101010101010101010101010101010101010101",
    "account": "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR",
    "message": "Privacy Pool Key Derivation [v1] (Nethermind) on Testnet (Test SDF Network ; September 2015)\nWARNING: signing this gives full control of your private funds. Only sign in the Stellar Private Payments app or CLI.",
    "sep53Digest": "338318321644c104378876de6b3b77feff6b47c7643207fedabcad7697d95fe7",
    "signature": "iGxKt7pyAL/WSNnGfwsK5RCkIxS9pGn+EojYb0swHpIN1xhvDbolwbuMDmf9so5lUfeqbuU5KwQsHcoXDo0qBA==",
    "noteKeyHash": "489ea8ca5c51f39d3970baaecdf7010543280c9e441d55bad51e2d95fb6c94c3",
    "encryptionKeyIkm": "090ec3c219f34d2b1520d0f226e238e1314dadb757de468c71560e18db0b8a7d",
    "notePublicKey": "8e5fa50e0087631fb9780902ee5e22af7240798723e20bee1b579055a520391e"
  },
  "passkeyPrf": {
    "saltLabel": "stealthbridge/passkey-prf/v1/spp-shielded-keys",
    "prfInput": "af4c9933f386c0b0b588289be7d9f2e3e7bbd0b4e5a80b9c40c86c9898cf70a9",
    "hkdfSalt": "stealthbridge/passkey-account/v1",
    "hkdfInfo": "spp-sep53-ed25519-seed",
    "prfOutput": "1111111111111111111111111111111111111111111111111111111111111111",
    "seed": "64ea500374e3b856e2b236f29b29030e1884e15430249f4a2fac5dcb36e84c62",
    "shieldedOwner": "GARAT7IBBI4V2NR4MYFYX332QV3G7X33EGIZDWNOKMQBHJOKTRBUH3XS"
  },
  "backupV2": {
    "passphrase": "TEST ONLY backup vector passphrase",
    "networkPassphrase": "Test SDF Network ; September 2015",
    "purpose": "wallet-keys",
    "salt": "000102030405060708090a0b0c0d0e0f",
    "iv": "a0a1a2a3a4a5a6a7a8a9aaab",
    "argon2idKey": "08ae961b199784c19bfbc68b4c57204bcf6651a765d0c710e445a5ecd0f2e976",
    "payload": {
      "owner": "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR",
      "wallet": "GDFLUSBRWIWHOSDHCK7CQKPTSOO5FB4UBJJEQMJQLVJKIPLCKSMVDHIT",
      "keySource": "device-key",
      "deviceSeed": "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=",
      "databaseKey": "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=",
      "createdAt": "2026-12-15T00:00:00.000Z"
    },
    "file": {
      "kind": "stealthbridge-shielded-keys",
      "version": 2,
      "network": "Test SDF Network ; September 2015",
      "purpose": "wallet-keys",
      "kdf": {
        "name": "argon2id",
        "version": 19,
        "memoryKiB": 65536,
        "iterations": 3,
        "parallelism": 4,
        "salt": "AAECAwQFBgcICQoLDA0ODw=="
      },
      "cipher": {
        "name": "AES-GCM",
        "iv": "oKGio6Slpqeoqaqr"
      },
      "ciphertext": "gQe+I8DtWnFBBjansqB9FPBiGSlmPrC5uAd2dQlJwkpX8d2RSnXYfprX7CQKi3aksN2FK3dHn4QYnI7FBat8HewYDZ7DXOGHCzCNIzK3nGRUXwcIYKE9mX8njzOjIzRAmloH0Bds2Lt7ExGP19Cn78EuxZlxpx5DA3t+b6A6BNqObr3veDaTU6iLc2C2vDSdIuYWdEaWzksGFYg0cyXA22at7J9lN5hlCwv504+Py2lBIQ8Ab8SreSnzK/dkf+1tg6korvfxaBUxfCIzfk7R8kdexv3X7MD885LsN9DM4XfY+/EivUFOKYy+W8IYaX6pig06JVk/FKTxlLtGbPaIJnEgREUMRd0SyN8hWu2DQ69QGv/i58ClVgjCuDMyvU4qgXzJTONhwRl0xhBEPXaWf7LLTk9Molx/4Fg7RYZGM3zv+Pwt1sQ8AoECUDA8sRtw7w=="
    }
  }
}
```
<!-- key-handling-vectors:end -->

- `sep53.signature` equals `stellar message sign` (Stellar CLI 30.0.1) for the same seed, and `sep53.notePublicKey` is what the pinned upstream CLI derives from it (`tests/fixtures/spp-key-vectors.testnet.json`).
- `sep53.noteKeyHash` and `sep53.encryptionKeyIkm` are upstream's intermediate hashes (`SHA-256(domain ‖ sig)`) before the field reduction and X-Wing key derivation.
- `backupV2.file` is exact for the given salt and IV; real files always take fresh random ones.

## Business payouts and auditors

- **Who pays:** the approver's own private balance. Their browser proves and sends; no key or proof leaves it. A treasury can top that balance up, and that deposit is public.
- **What StealthBridge's service reads:** a payout request's recipient, amount and reference, because a colleague has to see them to approve. Then the transaction hash.
- **What an auditor gets:** a file with the chosen payouts (the business's own records) and any proofs. The ledger confirms only that a transaction happened.
- **What a proof shows** (upstream's `selectiveDisclosure` circuits at 95f1e45): its maker owns these notes and they hold these amounts, for this auditor and purpose. It includes each note's nullifier, so its holder can later see when those notes are spent. It shows nothing about other payments.
- **Not possible with the `gvk off` pools we use:** a payer proving who they paid, an auditor key that opens payments later, and taking back something already shared. Pools with a view key (`traceable`, `viewOnly`) would let that key's holder read every payment in the pool, so we don't use them.
- **Treasury approvals** are passed between members as text. It contains the call, the approvers' public keys and their signatures: all public once carried out.
