# Anchors: turning private balances into local money

Researched on 2026-12-20 for [#68](https://github.com/stealthbridge-labs/stealthbridge-sdk/issues/68). It covers MoneyGram, one naira anchor, and a design for business payouts over SEP-31. Nobody was contacted. Anything marked **assumption** wasn't confirmed by a source.

## Recommendation

1. Keep Stellar's test anchor as the only one turned on. The SDK's SEP-24 client works with it today.
2. When mainnet is allowed, start with **MoneyGram**: it takes USDC, which we have a pool for, and it pays out cash. Ask for sandbox access first. That needs the owner, because it is a partner registration.
3. Don't build for LINK yet. It redeems its own token, NGNC, not USDC, so every cash-out would need a public swap first.
4. Don't build SEP-31 until a fintech partner asks for it. The design is below for review.

## What was found

| | MoneyGram Ramps | LINK (NGNC) |
| --- | --- | --- |
| Asset | USDC on Stellar [1] | NGNC only. GHSC and KESC are listed as pending [3] |
| Protocol | SEP-10 sign-in and SEP-24 [2] | SEP-10 and SEP-24. No SEP-31 or SEP-38 address is listed [3] |
| Cash-out limits | 1 to 2,500 USDC per transaction [4] | 10,000 to 5,000,000 NGNC [5] |
| Cash-in limits | 1 to 950 USDC per transaction [4] | Cash-in is off [5] |
| Fees | The service file says 0 fixed and 0 percent [4]. **Assumption:** the exchange rate may include a margin | A fee applies, amount not listed [5] |
| Testnet | A sandbox, on request through the partner portal [1] | None found. The service file is for the public network [3] |
| What it learns | Identity, account, amount, payout place. **Assumption** from SEP-24's purpose; the exact documents depend on the country | The same **assumption** |
| Access | Partner registration and an allow-listed domain [1][2] | **Assumption:** an agreement is needed |

A second naira anchor, Cowrie, didn't answer at `cowrie.exchange` on 2026-12-20.

### Risks

- **Old integrations stop working.** MoneyGram's older service address now tells users that their wallet uses a version that is no longer supported [6]. Confirm the current addresses with MoneyGram before building.
- **Non-custodial rule.** MoneyGram requires the account that signs in to be the one that pays [2]. Our flow does this: the private balance is withdrawn to the user's own account, which pays the anchor. It also means the withdrawal can be linked to the cash-out by amount and time.
- **Passkey accounts.** They have contract addresses, which need SEP-45 sign-in. Stellar's test anchor offers it; neither anchor above lists it.
- **Terms** weren't reviewed. They are only available to partners (**assumption**).

## SEP-31 for businesses: design for review

[SEP-31](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md) (version 3.1.0) lets a sending business pay a person through a receiving anchor. The receiver needs no Stellar account.

1. The fintech and the anchor sign an agreement. The anchor knows the fintech by its Stellar account.
2. The fintech signs in with SEP-10, from its own server.
3. It registers the sender and the receiver with the anchor (SEP-12). It may ask for a fixed rate (SEP-38).
4. It creates the transaction. The anchor answers with an account and a memo.
5. The fintech withdraws from its private balance to its own account, then pays the anchor with the memo.
6. The anchor pays out and reports the status.

| Who | Learns |
| --- | --- |
| The receiving anchor | The sender, the receiver, the amount and the payout details |
| The public ledger | The fintech's account, the anchor's account and the amount of each payout |
| StealthBridge | Nothing new, if the fintech's server talks to the anchor directly |
| Stays private | How the fintech was funded inside the pool, and by whom |

Paying several receivers from one withdrawal hides which withdrawal paid whom, but each payment to the anchor stays public.

We would need from a fintech: its licence and agreement with the anchor, its own identity checks, and a server that holds the anchor login. The SDK would add a server-side client in the style of `@stealthbridge/sdk/anchor`. StealthBridge's servers would never receive identity data.

## Follow-up issues to open if the owner agrees

- Request MoneyGram sandbox access and run the SDK's anchor client against it.
- SEP-45 sign-in, so passkey accounts can use anchors.
- A server-side SEP-31 client, once a partner is named.

## Sources

All read on 2026-12-20.

1. [MoneyGram Ramps overview](https://developer.moneygram.com/moneygram-developer/docs/integrate-moneygram-ramps) and [Stellar's MoneyGram page](https://developers.stellar.org/docs/tools/ramps/moneygram)
2. [Stellar's MoneyGram integration guide](https://developers.stellar.org/docs/building-apps/moneygram-access-integration-guide), as quoted by a search engine. The page now forwards to MoneyGram's overview, so confirm these two points with MoneyGram.
3. [LINK's service file](https://ngnc.online/.well-known/stellar.toml)
4. [MoneyGram's live SEP-24 limits](https://stellar.moneygram.com/stellaradapterservice/sep24/info)
5. [LINK's live SEP-24 limits](https://anchor.ngnc.online/sep24/info)
6. [MoneyGram's older service address](https://stellar.moneygram.com/stellaradapterservice/.well-known/stellar.toml)
