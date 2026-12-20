"use client";
import { useEffect, useState, type FormEvent } from "react";
import { PrivatePaymentsProvider, usePrivateBalance, usePrivateClient, useReceipts, useSendPrivately, useWallet } from "@stealthbridge/react";
import { createPrivateClient, TESTNET_DEPLOYMENT, TESTNET_POOLS, type PrivateAsset, type ProgressEvent, type WalletOption } from "@stealthbridge/sdk/private";
import { HISTORY_URL, HORIZON_URL, RPC_URL } from "../lib/settings";

const makeClient = () => createPrivateClient({
  network: "testnet",
  networkPassphrase: "Test SDF Network ; September 2015",
  rpcUrl: RPC_URL, horizonUrl: HORIZON_URL, bootnodeUrl: HISTORY_URL,
  deployment: TESTNET_DEPLOYMENT, pools: TESTNET_POOLS,
  upstreamBaseUrl: "/spp/", // copied there by scripts/copy-client.mjs, checked by the SDK
});

const STEP: Record<ProgressEvent["stage"], string> = {
  preparing: "Preparing…", "loading-circuits": "Loading…", proving: "Making the privacy proof on this device…", "awaiting-signature": "Approve in your wallet",
  submitting: "Sending to Stellar…", "awaiting-confirmation": "Waiting for Stellar to confirm…", confirmed: "Confirmed",
};

export function Payments() {
  return <PrivatePaymentsProvider client={makeClient}><Connect /></PrivatePaymentsProvider>;
}

function Connect() {
  const { wallet, status, error, listWallets, connect, disconnect } = useWallet();
  const [options, setOptions] = useState<WalletOption[]>([]);
  useEffect(() => { listWallets().then(setOptions, () => setOptions([])); }, [listWallets]);
  if (wallet) return <><Balance onDisconnect={disconnect} /><Send /><Move /><Receipts /></>;
  return (
    <section>
      <h2>Connect a wallet</h2>
      <p className="note">Your wallet signs a message that opens your private balance on this device. It can&apos;t move money.</p>
      {options.filter((w) => w.installed).map((w) => <button key={w.id} disabled={status === "working"} onClick={() => connect(w.id)}>{w.name}</button>)}
      {status === "working" && <p role="status">Opening your private balance…</p>}
      {error && <p className="error" role="alert">{error.message}</p>}
    </section>
  );
}

function Balance({ onDisconnect }: { onDisconnect: () => void }) {
  const { balances, status, error, refresh } = usePrivateBalance();
  const run = usePrivateClient();
  const [address, setAddress] = useState<string | null>(null);
  const list = (rows?: Array<{ amount: string; asset: string }>) => rows?.map((b) => `${b.amount} ${b.asset}`).join(", ") || "0";
  return (
    <section>
      <h2>Balance</h2>
      <p>Private: {balances ? list(balances.private) : "…"}</p>
      <p>Public: {balances ? list(balances.public) : "…"}</p>
      {error && <p className="error" role="alert">{error.message}</p>}
      <button disabled={status === "working"} onClick={() => refresh()}>Check for new payments</button>
      <button onClick={() => run((c) => c.getShieldedAddress()).then((a) => setAddress(a.value), () => setAddress(null))}>Show my private address</button>
      {address && <p>Give this to someone who wants to pay you: <code>{address}</code></p>}
      <button onClick={onDisconnect}>Disconnect</button>
    </section>
  );
}

function AssetAndAmount() {
  return (
    <>
      <label>Amount<input name="amount" inputMode="decimal" required /></label>
      <label>Currency<select name="asset" defaultValue="XLM"><option>XLM</option><option>EURC</option><option>USDC</option></select></label>
    </>
  );
}
const read = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  return { to: String(f.get("to") ?? "").trim(), amount: String(f.get("amount")).trim(), asset: f.get("asset") as PrivateAsset };
};

function Send() {
  const { send, status, progress, receipt, error } = useSendPrivately();
  return (
    <section>
      <h2>Send privately</h2>
      <form onSubmit={(e) => { void send(read(e)); }}>
        <label>To (sbz1:… or a registered G…)<input name="to" required autoComplete="off" /></label>
        <AssetAndAmount />
        <button disabled={status === "working"}>Send</button>
      </form>
      {progress && <p role="status">{STEP[progress.stage]}</p>}
      {receipt && <p role="status">Confirmed by Stellar in ledger {receipt.ledger}.</p>}
      {error && <p className="error" role="alert">{error.message}{error.mayHaveBeenSent && " It may have been sent: check your balance before trying again."}</p>}
    </section>
  );
}

/** Adding and withdrawing money: public steps, through the client itself. */
function Move() {
  const run = usePrivateClient();
  const { wallet } = useWallet();
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const move = async (kind: "shield" | "withdraw", e: FormEvent<HTMLFormElement>) => {
    const { asset, amount } = read(e);
    const onProgress = (p: ProgressEvent) => setNote({ text: STEP[p.stage] });
    setBusy(true);
    try {
      const r = await run((c) => (kind === "shield" ? c.shield(asset, amount, { onProgress }) : c.withdraw(wallet!.address, asset, amount, { onProgress })));
      setNote({ text: `Confirmed by Stellar in ledger ${r.ledger}.` });
    } catch (err) { setNote({ text: err instanceof Error ? err.message : "That didn't work.", error: true }); } finally { setBusy(false); }
  };
  return (
    <section>
      <h2>Add or withdraw money</h2>
      <p className="note">Both are public: anyone can see your account and the amount.</p>
      <form onSubmit={(e) => void move("shield", e)}><AssetAndAmount /><button disabled={busy}>Add to my private balance</button></form>
      <form onSubmit={(e) => void move("withdraw", e)}><AssetAndAmount /><button disabled={busy}>Withdraw to my wallet</button></form>
      {note && <p className={note.error ? "error" : undefined} role={note.error ? "alert" : "status"}>{note.text}</p>}
    </section>
  );
}

const KIND = { shield: "Added", "private-send": "Sent privately", "private-receive": "Received privately", withdraw: "Withdrawn", register: "Registered" } as const;
function Receipts() {
  const { receipts } = useReceipts();
  return (
    <section>
      <h2>Receipts</h2>
      <p className="note">Kept on this device only.</p>
      {receipts.length === 0 ? <p>None yet.</p> : <ul>{receipts.map((r) => <li key={r.id}>{KIND[r.kind]}: {r.amount} {r.asset}, {new Date(r.confirmedAt).toLocaleString()}</li>)}</ul>}
    </section>
  );
}
