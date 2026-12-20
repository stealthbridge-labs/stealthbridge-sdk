import { Payments } from "./payments";

export default function Page() {
  return (
    <main>
      <h1>Private payments on Stellar Testnet</h1>
      <p className="note">Test money only. Adding and withdrawing money is public. Payments in between hide who paid whom and how much.</p>
      <Payments />
    </main>
  );
}
