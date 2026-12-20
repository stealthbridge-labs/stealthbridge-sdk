// Pays someone privately from Node on Stellar Testnet.
//
//   npm install @stealthbridge/sdk stellar-private-payments@0.5.0
//   read -rs STEALTHBRIDGE_PASSPHRASE && export STEALTHBRIDGE_PASSPHRASE
//   node send.mjs G…RECIPIENT 2
import { createAccount, createNodePrivateClient, openAccount } from "@stealthbridge/sdk/private/node";

const [to, amount = "2"] = process.argv.slice(2);
const passphrase = process.env.STEALTHBRIDGE_PASSPHRASE;
if (!to || !passphrase) throw new Error("Give a recipient, and the passphrase in STEALTHBRIDGE_PASSPHRASE.");

const { client, keys, close } = await createNodePrivateClient({
  directory: "./stealthbridge-data", // encrypted keys and notes; keep it out of git
  passphrase,
  create: true,
  bootnodeUrl: "https://stealthbridge-backend.vercel.app/v1/history", // pool history older than a week
});
try {
  const account = await openAccount(keys).catch(async (e) => {
    if (e.code !== "KEYS_MISSING") throw e;
    const made = await createAccount(keys);
    await fetch(`https://friendbot.stellar.org/?addr=${made.address}`); // free test XLM
    return made;
  });
  await client.connectSigner("local-key", account);
  const onProgress = (p) => console.error(p.stage);

  const held = (await client.balances()).private.find((b) => b.asset === "XLM")?.amount ?? "0";
  if (Number(held) < Number(amount) + 1) await client.shield("XLM", String(Number(amount) + 1), { onProgress }); // public
  const receipt = await client.sendPrivately(to, "XLM", amount, { onProgress }); // recipient and amount stay private
  console.log(`Confirmed in ledger ${receipt.ledger}: ${receipt.txHash}`);
} finally {
  await close();
}
