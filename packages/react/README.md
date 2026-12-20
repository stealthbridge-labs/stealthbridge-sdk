# @stealthbridge/react

React hooks for private stablecoin payments on Stellar, over [`@stealthbridge/sdk`](https://www.npmjs.com/package/@stealthbridge/sdk). **Testnet only, no real money.** Same version number as the SDK.

```bash
echo "@jsr:registry=https://npm.jsr.io" >> .npmrc
npm install @stealthbridge/react @stealthbridge/sdk stellar-private-payments@0.5.0 \
  @creit-tech/stellar-wallets-kit@npm:@jsr/creit-tech__stellar-wallets-kit@2.8.0
```

```tsx
"use client";
import { PrivatePaymentsProvider, usePrivateBalance, useSendPrivately, useWallet } from "@stealthbridge/react";
import { createPrivateClient } from "@stealthbridge/sdk/private";
import { config } from "./stealthbridge"; // see "Private payments" in the SDK's README

export function App() {
  return <PrivatePaymentsProvider client={() => createPrivateClient(config)}><Pay /></PrivatePaymentsProvider>;
}

function Pay() {
  const { wallet, connect, status, error } = useWallet();
  const { balances } = usePrivateBalance();
  const payment = useSendPrivately();

  if (!wallet) return <button disabled={status === "working"} onClick={() => connect("varial")}>{error?.message ?? "Connect"}</button>;
  return (
    <form action={(f) => payment.send({ to: String(f.get("to")), asset: "EURC", amount: String(f.get("amount")) })}>
      <p>Private balance: {balances?.private.map((b) => `${b.amount} ${b.asset}`).join(", ")}</p>
      <input name="to" required /> <input name="amount" required />
      <button disabled={payment.status === "working"}>Send privately</button>
      {payment.progress && <p>{payment.progress.stage}</p>}
      {payment.receipt && <p>Confirmed in ledger {payment.receipt.ledger}</p>}
      {payment.error && <p role="alert">{payment.error.mayHaveBeenSent ? "This may have been sent. Check your balance before trying again." : payment.error.message}</p>}
    </form>
  );
}
```

| Hook | Gives you |
| --- | --- |
| `useWallet()` | `wallet`, `connect(id)`, `connectSigner(id, signer)`, `disconnect()`, `listWallets()` |
| `usePrivateBalance()` | `balances` (private and public), `refresh()` |
| `useSendPrivately()` | `send({ to, asset, amount, hideSender? })`, `receipt`, `reset()` |
| `useReceipts()` | `receipts`, `refresh()` |
| `usePrivateClient()` | `run((client) => client.shield("EURC", "10"))` for everything else |

Each of the first four also has `status` (`idle`, `working`, `success`, `error`), `error` (a `PrivateError` with a stable `code`) and `progress`. `success` for a payment means Stellar confirmed it.

Adding money to the private balance and withdrawing it are public on Stellar. Only payments inside the pool hide who paid whom and how much.

`useSendPrivately()` shows only the current connection’s progress, error and receipt.
Disconnecting or switching wallets resets the display, including when you reconnect
the same account. This does not cancel a submitted payment. The original caller
can still await `send()` and should check the original account before retrying.
