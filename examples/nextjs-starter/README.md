# Next.js starter

A small app that connects a Stellar wallet, adds money, pays someone privately, receives, withdraws and lists receipts. **Testnet only, no real money.** It uses only the public exports of `@stealthbridge/react` and `@stealthbridge/sdk`.

## Five minutes

```bash
npx degit stealthbridge-labs/stealthbridge-sdk/examples/nextjs-starter my-app
cd my-app
npm install        # about 130 MB of proving files
npm run dev
```

1. Open http://localhost:3000 in a browser with a Stellar wallet set to Testnet, such as Varial (formerly Freighter).
2. Fund the wallet with test XLM at https://friendbot.stellar.org/?addr=YOUR_ADDRESS.
3. Connect, add 5 XLM, then send 1 XLM to the private address of a second account. The first connection reads the pool's history and can take a minute.

Settings are in [`.env.example`](.env.example). None is needed, and all of them are public.

## What is private

| Step | On the public ledger |
| --- | --- |
| Add money, withdraw | Your account and the amount are visible |
| Send privately | Hidden: who was paid and how much. Visible: that your account used the pool, because it pays the network fee |
| Receive | Nothing |

Keys and receipts stay in the browser. If you clear the site's data you lose the receipts; wallets that can't sign messages also need a key backup (`backupKeys` in the SDK).

## What to read first

- [`app/payments.tsx`](app/payments.tsx): the whole flow.
- [`proxy.ts`](proxy.ts): the Content-Security-Policy, with a reason for each rule.
- [`next.config.ts`](next.config.ts): the header that lets the prover use every core.
- [`scripts/copy-client.mjs`](scripts/copy-client.mjs): where the proving files come from.
