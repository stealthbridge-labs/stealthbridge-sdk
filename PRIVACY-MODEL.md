# Privacy model (SDK)

The canonical model is in the contracts repository: [PRIVACY-MODEL.md](https://github.com/stealthbridge-labs/stealthbridge-contracts/blob/main/PRIVACY-MODEL.md). The SDK carries the same facts as data, `disclosureFor(rail, operation)`, so apps render receipts and copy from one source.

SDK rules:

- Shielded keys, notes, witnesses and proofs are created and kept on the device. No SDK call sends them to a server.
- `assertRailEnabled` takes the network. Mainnet is refused until the canonical lock records GO; there is no override.
- A private send never falls back to a public payment.
- Status ("sent", "confirmed") comes from observed chain state (`client.transaction`), never from a client assertion.
