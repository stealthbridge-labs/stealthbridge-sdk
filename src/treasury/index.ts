/**
 * `@stealthbridge/sdk/treasury`: the business treasury account (`treasury-v1`,
 * stealthbridge-contracts accounts/treasury-account) on Stellar Testnet.
 *
 * Several approvers together move the treasury's PUBLIC balance into a locked
 * shielded pool; several admins change members, thresholds and limits. The
 * treasury, its signers, who approved and every deposit are public. Privacy
 * starts only once the money is inside the pool.
 *
 * Collecting approvals needs no server. A proposal is a small text
 * (`encodeProposal`) the members pass to each other; it holds only what the
 * ledger will show anyway: the call, the approvals so far and an expiry. Every
 * approval is verified when a proposal is read. Whether a proposal was carried
 * out comes from the ledger only (`proposalStatus`).
 */
import { PrivateError } from "../private/errors.js";
import type { StellarSigner } from "../private/types.js";
import { accountSequence, assembleTransaction, contractWasm, simulate, waitForTransaction, type Rpc } from "../passkey/account.js";
import { authDigest, authDigestPreimage, newNonce, signAccountAuthEntry } from "../passkey/auth.js";
import { b64url, fromB64url, type Assertion } from "../passkey/webauthn.js";
import {
  addr, authPreimage, bytes, bytesEqual, concat, decodeAuthEntry, decodeHostFunction, decodeScVal, encodeAuthEntry, encodeHostFunction,
  encodeInvocation, encodeScVal, field, flatten, fromB64, i128, sha256, struct, sym, toB64, toHex, u32, vec, writeScAddress, XdrWriter,
  type AuthEntry, type HostFunction, type Invocation, type InvokeContract, type ScVal,
} from "../passkey/xdr.js";
import { strkeyPayload } from "../wallet.js";

/** From stealthbridge-contracts deployments/testnet/business-treasury.v1.json. */
export const TREASURY_TESTNET = Object.freeze({
  profile: "treasury-v1" as const,
  networkPassphrase: "Test SDF Network ; September 2015",
  accountWasmHash: "c35f4b2ed9e2d399da4b519e2f853dbabfdff5ec2854a725668caf69fd0fdd89",
  webauthnVerifier: "CCNIIIKIXH7N535W2NHCVGOY34LBROUTAW2H3CPSRRSJ7JDN6JSEM7Y6",
  thresholdPolicy: "CBJ2CW5RQ4SFCRXZD6DF54PFRHI3PB2YIQDXPHIH452HXW45VXEYMG7C",
  spendingLimitPolicy: "CBPEVGBQFW2FDHACDFJVIAHEYFVZII67DA6M7UUI2QDGG5A3DDB5MBR4",
  /** Deployed for tests, with disposable signers. */
  testTreasury: "CBLYX7LNLRSZVJKFTSIUZBNCMVY44GBTUKAC7ZJMKZBLWBEL57FBCYLS",
});
/** The contract code and rules a treasury is checked against. `TREASURY_TESTNET` is the only one. */
export type TreasuryProfile = { [K in keyof typeof TREASURY_TESTNET]: (typeof TREASURY_TESTNET)[K] extends "treasury-v1" ? "treasury-v1" : string };

/** Default life of a proposal: about a day. A deposit's proof can go stale sooner. */
export const PROPOSAL_LEDGERS = 17_280;

/** A member: a passkey (its on-chain key data) or a Stellar account. */
export type TreasurySigner = { kind: "passkey"; keyData: Uint8Array } | { kind: "wallet"; address: string };
/** Approvers decide payments; admins decide changes to the team and limits. */
export type TreasuryRole = "approver" | "admin";
/** The members of one role and how many must approve. */
export interface TreasuryTeam { signers: TreasurySigner[]; threshold: number }
/** Most one payment, and all payments in a period, may move. In base units. */
export interface TreasuryLimits { perPayment: bigint; perPeriod: bigint }
/** A pool this treasury may pay into, with its on-chain rules and limits. */
export interface TreasuryPool { pool: string; token: string; poolRule: number; tokenRule: number; limits: TreasuryLimits }
/** A treasury as read from the ledger. */
export interface TreasuryState {
  address: string;
  pools: TreasuryPool[];
  adminRule: number;
  periodLedgers: number;
  approvers: TreasuryTeam;
  admins: TreasuryTeam;
}

/** A change to the team, threshold or limits that admins can approve. */
export type TreasuryChange =
  | { action: "add_member" | "remove_member"; role: TreasuryRole; signer: TreasurySigner }
  | { action: "set_threshold"; role: TreasuryRole; threshold: number }
  | { action: "set_limits"; token: string; limits: TreasuryLimits };

/** One member's approval inside a request. */
export interface Approval { signer: ScVal; value: Uint8Array; entry?: AuthEntry }
/** Read one with `decodeProposal`, build one with `proposeDeposit` or `proposeChange`. */
export interface TreasuryProposal {
  readonly treasury: string;
  readonly func: HostFunction;
  readonly root: Invocation;
  readonly nonce: bigint;
  readonly expirationLedger: number;
  /** Verified against this proposal, not yet against the treasury's current members. */
  readonly approvals: readonly Approval[];
}

const bad = (why: string) => new PrivateError("INVALID_INPUT", `${why} Nothing was signed or sent.`);
const roleVal = (r: TreasuryRole) => u32(r === "admin" ? 1 : 0);
const limitsVal = (l: TreasuryLimits) => struct({ per_payment: i128(l.perPayment), per_period: i128(l.perPeriod) });

function signerVal(s: TreasurySigner, profile: TreasuryProfile): ScVal {
  return s.kind === "passkey" ? vec([sym("External"), addr(profile.webauthnVerifier), bytes(s.keyData)]) : vec([sym("Delegated"), addr(s.address)]);
}
function readSigner(v: ScVal, profile: TreasuryProfile): TreasurySigner | null {
  if (v.type !== "vec" || v.value[0]?.type !== "symbol") return null;
  const [tag, who, key] = v.value;
  if (who?.type !== "address") return null;
  if (tag.value === "Delegated" && v.value.length === 2 && who.value.startsWith("G")) return { kind: "wallet", address: who.value };
  if (tag.value === "External" && v.value.length === 3 && who.value === profile.webauthnVerifier && key?.type === "bytes" && key.value.length > 65) {
    return { kind: "passkey", keyData: key.value };
  }
  return null;
}
/** Stable id of a signer, for lists: `G…` or the passkey's public key in hex. */
export function treasurySignerId(s: TreasurySigner): string {
  return s.kind === "wallet" ? s.address : toHex(s.keyData.subarray(0, 65));
}

// ------------------------------------------------------------------- read

/**
 * The treasury's members, thresholds, pools and limits, from the ledger.
 * Refuses an account that doesn't run the pinned treasury code. `source` is
 * any existing G account; nothing is signed or sent.
 */
export async function readTreasury(rpc: Rpc, address: string, source: string, profile: TreasuryProfile = TREASURY_TESTNET): Promise<TreasuryState> {
  const no = () => new PrivateError("ACCOUNT_MISMATCH", `${address} is not a StealthBridge treasury on this network.`);
  if (strkeyPayload(address)?.kind !== "C" || await contractWasm(rpc, address) !== profile.accountWasmHash) throw no();
  const view = async (fn: string, args: ScVal[]) => {
    const sim = await simulate(rpc, source, { kind: "invoke", call: { contract: address, fn, args } });
    const xdr = sim.results?.[0]?.xdr;
    if (sim.error || !xdr) throw no();
    return decodeScVal(fromB64(xdr));
  };
  const [p, approvers, admins] = await Promise.all([view("profile", []), view("team", [u32(0)]), view("team", [u32(1)])]);
  const bindings = field(p, "bindings");
  for (const [name, want] of [["passkey_verifier", profile.webauthnVerifier], ["threshold_policy", profile.thresholdPolicy], ["spending_limit_policy", profile.spendingLimitPolicy]] as const) {
    const v = field(bindings, name);
    if (v?.type !== "address" || v.value !== want) throw no();
  }
  const lookup = (map: ScVal | undefined, key: string) => (map?.type === "map" ? map.value.find(([k]) => k.type === "address" && k.value === key)?.[1] : undefined);
  const list = field(p, "pools"), adminRule = field(p, "admin_rule"), period = field(p, "period_ledgers");
  if (list?.type !== "vec" || adminRule?.type !== "u32" || period?.type !== "u32") throw no();
  const pools = list.value.map((x): TreasuryPool => {
    const pool = field(x, "pool"), token = field(x, "token");
    if (pool?.type !== "address" || token?.type !== "address") throw no();
    const poolRule = lookup(field(p, "pool_rules"), pool.value), tokenRule = lookup(field(p, "token_rules"), token.value);
    const limits = lookup(field(p, "limits"), token.value);
    const perPayment = field(limits, "per_payment"), perPeriod = field(limits, "per_period");
    if (poolRule?.type !== "u32" || tokenRule?.type !== "u32" || perPayment?.type !== "i128" || perPeriod?.type !== "i128") throw no();
    return { pool: pool.value, token: token.value, poolRule: poolRule.value, tokenRule: tokenRule.value, limits: { perPayment: perPayment.value, perPeriod: perPeriod.value } };
  });
  const team = (v: ScVal): TreasuryTeam => {
    const signers = field(v, "signers"), threshold = field(v, "threshold");
    if (signers?.type !== "vec" || threshold?.type !== "u32") throw no();
    return { signers: signers.value.map((s) => readSigner(s, profile) ?? (() => { throw no(); })()), threshold: threshold.value };
  };
  return { address, pools, adminRule: adminRule.value, periodLedgers: period.value, approvers: team(approvers), admins: team(admins) };
}

// ------------------------------------------------------------------- what a proposal does

/** What a request would do, decoded from the request itself. */
export type ProposalSummary =
  | { kind: "deposit"; pool: string; token: string; amount: bigint }
  | { kind: "change"; change: TreasuryChange };

/** The rules and the meaning of a call, or a refusal: mirrors the contract's own shape check. */
function inspect(state: TreasuryState, root: Invocation, profile: TreasuryProfile): { ruleIds: number[]; summary: ProposalSummary; team: TreasuryTeam } {
  const contexts = flatten(root);
  const first = contexts[0];
  if (first?.kind !== "contract") throw bad("This isn't a treasury action.");
  const { contract, fn, args } = first.call;
  if (contract === state.address) {
    const change = readChange(fn, args, profile);
    if (contexts.length !== 1 || !change) throw bad("The treasury doesn't allow this change.");
    return { ruleIds: [state.adminRule], summary: { kind: "change", change }, team: state.admins };
  }
  const pool = state.pools.find((p) => p.pool === contract);
  const move = contexts[1];
  if (!pool || fn !== "transact" || contexts.length !== 2 || move?.kind !== "contract") throw bad("A treasury can only add money to its own private pools.");
  const [from, to, amount] = move.call.args;
  if (move.call.contract !== pool.token || move.call.fn !== "transfer" || move.call.args.length !== 3 || from?.type !== "address" || from.value !== state.address
    || to?.type !== "address" || to.value !== pool.pool || amount?.type !== "i128" || amount.value <= 0n) throw bad("This isn't a plain deposit from the treasury.");
  if (amount.value > pool.limits.perPayment) throw bad("This is over the treasury's limit for one payment.");
  return { ruleIds: [pool.poolRule, pool.tokenRule], summary: { kind: "deposit", pool: pool.pool, token: pool.token, amount: amount.value }, team: state.approvers };
}

function readChange(fn: string, args: ScVal[], profile: TreasuryProfile): TreasuryChange | null {
  const [a, b] = args;
  if (args.length !== 2) return null;
  const role: TreasuryRole | null = a?.type === "u32" ? (a.value === 0 ? "approver" : a.value === 1 ? "admin" : null) : null;
  if ((fn === "add_member" || fn === "remove_member") && role && b) {
    const signer = readSigner(b, profile);
    return signer && { action: fn, role, signer };
  }
  if (fn === "set_threshold" && role && b?.type === "u32") return { action: fn, role, threshold: b.value };
  if (fn === "set_limits" && a?.type === "address") {
    const p = field(b, "per_payment"), q = field(b, "per_period");
    if (p?.type === "i128" && q?.type === "i128") return { action: fn, token: a.value, limits: { perPayment: p.value, perPeriod: q.value } };
  }
  return null;
}

// ------------------------------------------------------------------- propose

async function propose(rpc: Rpc, state: TreasuryState, call: InvokeContract, source: string, ledgers: number, profile: TreasuryProfile): Promise<TreasuryProposal> {
  const func: HostFunction = { kind: "invoke", call };
  const sim = await simulate(rpc, source, func);
  if (sim.error) {
    const text = String(sim.error);
    if (/Error\(Contract, #(8|10|13)\)|balance|insufficient/i.test(text)) throw new PrivateError("INSUFFICIENT_BALANCE", "The treasury doesn't hold enough for this. Nothing was sent.");
    throw new PrivateError("POOL_REFUSED", `This would fail: ${text.slice(0, 300)}. Nothing was sent.`);
  }
  const entries = (sim.results?.[0]?.auth ?? []).map((e) => decodeAuthEntry(fromB64(e)));
  const mine = entries[0];
  if (entries.length !== 1 || mine?.credentials.type !== "address" || mine.credentials.address !== state.address) {
    throw new PrivateError("POOL_REFUSED", "This asks for unexpected authorisations. Nothing was sent.");
  }
  if (mine.root.fn.kind !== "contract" || !bytesEqual(encodeHostFunction({ kind: "invoke", call: mine.root.fn.call }), encodeHostFunction(func))) {
    throw new PrivateError("POOL_REFUSED", "The network asked to approve something other than this request. Nothing was sent.");
  }
  inspect(state, mine.root, profile);
  return { treasury: state.address, func, root: mine.root, nonce: newNonce(), expirationLedger: sim.latestLedger + ledgers, approvals: [] };
}

/**
 * Propose adding treasury money to a private balance. `call` comes from
 * `PrivateClient.prepareDepositFrom(state.address, …)`: the proof was built by,
 * and the private balance belongs to, the member who prepared it.
 */
export function proposeDeposit(rpc: Rpc, state: TreasuryState, call: InvokeContract, source: string, o: { ledgers?: number; profile?: TreasuryProfile } = {}): Promise<TreasuryProposal> {
  return propose(rpc, state, call, source, o.ledgers ?? PROPOSAL_LEDGERS, o.profile ?? TREASURY_TESTNET);
}

/** Propose a change to members, thresholds or limits (approved by admins). */
export function proposeChange(rpc: Rpc, state: TreasuryState, change: TreasuryChange, source: string, o: { ledgers?: number; profile?: TreasuryProfile } = {}): Promise<TreasuryProposal> {
  const profile = o.profile ?? TREASURY_TESTNET;
  const args = change.action === "set_limits" ? [addr(change.token), limitsVal(change.limits)]
    : change.action === "set_threshold" ? [roleVal(change.role), u32(change.threshold)]
      : [roleVal(change.role), signerVal(change.signer, profile)];
  return propose(rpc, state, { contract: state.address, fn: change.action, args }, source, o.ledgers ?? PROPOSAL_LEDGERS, profile);
}

// ------------------------------------------------------------------- approve

async function digests(p: TreasuryProposal, ruleIds: number[], profile: TreasuryProfile): Promise<{ payload: Uint8Array; digest: Uint8Array }> {
  const payload = await sha256(await authPreimage(profile.networkPassphrase, p.nonce, p.expirationLedger, p.root));
  return { payload, digest: await authDigest(p.treasury, ruleIds, payload) };
}
/** What a wallet signer authorises: the treasury's `__check_auth` over this proposal's digest. */
const walletRoot = (p: TreasuryProposal, ruleIds: number[], payload: Uint8Array): Invocation =>
  ({ fn: { kind: "contract", call: { contract: p.treasury, fn: "__check_auth", args: [authDigestPreimage(p.treasury, ruleIds, payload)] } }, subs: [] });

/** The person approving: a connected wallet or a member's passkey. */
export type TreasuryApprover =
  /** A member's passkey: one WebAuthn assertion over the given challenge. */
  | {
    kind: "passkey";
    keyData: Uint8Array;
    /** Asks the passkey to approve the challenge. */
    assert(challenge: Uint8Array): Promise<Assertion>;
  }
  /** A member's Stellar wallet. It must support signAuthEntry. */
  | { kind: "wallet"; signer: Pick<StellarSigner, "address" | "signAuthEntry"> };

/** Add this member's approval. Refuses anyone who isn't a current signer of the role, before any prompt. */
export async function approveProposal(p: TreasuryProposal, state: TreasuryState, who: TreasuryApprover, profile: TreasuryProfile = TREASURY_TESTNET): Promise<TreasuryProposal> {
  if (p.treasury !== state.address) throw bad("This proposal is for another treasury.");
  const { ruleIds, team } = inspect(state, p.root, profile);
  const me: TreasurySigner = who.kind === "wallet" ? { kind: "wallet", address: who.signer.address } : { kind: "passkey", keyData: who.keyData };
  const member = team.signers.find((s) => s.kind === me.kind && treasurySignerId(s) === treasurySignerId(me));
  if (!member) throw new PrivateError("NOT_A_SIGNER", "You aren't one of the people who can approve this. Nothing was signed.");
  const { payload, digest } = await digests(p, ruleIds, profile);
  let approval: Approval;
  if (who.kind === "wallet") {
    const entry: AuthEntry = {
      credentials: { type: "address", address: who.signer.address, nonce: newNonce(), expiration: p.expirationLedger, signature: { type: "void" } },
      root: walletRoot(p, ruleIds, payload),
    };
    approval = { signer: signerVal(member, profile), value: new Uint8Array(), entry: await signAccountAuthEntry(entry, who.signer, { networkPassphrase: profile.networkPassphrase, expirationLedger: p.expirationLedger }) };
  } else {
    const a = await who.assert(digest);
    approval = {
      signer: signerVal(member, profile),
      value: encodeScVal(struct({ authenticator_data: bytes(a.authenticatorData), client_data: bytes(a.clientDataJSON), signature: bytes(a.signature) })),
    };
  }
  if (!(await validApproval(p, approval, ruleIds, profile))) throw new PrivateError("PASSKEY_UNAVAILABLE", "The approval doesn't match this proposal. Nothing was sent.");
  return withApprovals(p, [approval]);
}

async function validApproval(p: TreasuryProposal, a: Approval, ruleIds: number[], profile: TreasuryProfile): Promise<boolean> {
  try {
    const signer = readSigner(a.signer, profile);
    const { payload, digest } = await digests(p, ruleIds, profile);
    if (signer?.kind === "wallet") {
      const c = a.entry?.credentials;
      if (!a.entry || a.value.length !== 0 || c?.type !== "address" || c.address !== signer.address || c.expiration !== p.expirationLedger) return false;
      if (!bytesEqual(encodeInvocation(a.entry.root), encodeInvocation(walletRoot(p, ruleIds, payload)))) return false;
      const sig = c.signature.type === "vec" && c.signature.value.length === 1 ? c.signature.value[0] : undefined;
      const pub = field(sig, "public_key"), raw = field(sig, "signature");
      const owner = strkeyPayload(signer.address)!.bytes;
      if (pub?.type !== "bytes" || raw?.type !== "bytes" || !bytesEqual(pub.value, owner)) return false;
      const key = await crypto.subtle.importKey("raw", owner as BufferSource, { name: "Ed25519" }, false, ["verify"]);
      const message = await sha256(await authPreimage(profile.networkPassphrase, c.nonce, c.expiration, a.entry.root));
      return await crypto.subtle.verify({ name: "Ed25519" }, key, raw.value as BufferSource, message as BufferSource);
    }
    if (signer?.kind !== "passkey" || a.entry) return false;
    const data = decodeScVal(a.value);
    const auth = field(data, "authenticator_data"), client = field(data, "client_data"), sig = field(data, "signature");
    if (auth?.type !== "bytes" || client?.type !== "bytes" || sig?.type !== "bytes" || sig.value.length !== 64) return false;
    const c = JSON.parse(new TextDecoder().decode(client.value)) as { type?: string; challenge?: string };
    if (c.type !== "webauthn.get" || c.challenge !== b64url(digest)) return false;
    const key = await crypto.subtle.importKey("raw", signer.keyData.slice(0, 65) as BufferSource, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig.value as BufferSource, concat(auth.value, await sha256(client.value)) as BufferSource);
  } catch { return false; }
}

function withApprovals(p: TreasuryProposal, more: readonly Approval[]): TreasuryProposal {
  const all = new Map(p.approvals.map((a) => [toB64(encodeScVal(a.signer)), a]));
  for (const a of more) all.set(toB64(encodeScVal(a.signer)), a);
  return { ...p, approvals: [...all.values()] };
}

const core = (p: TreasuryProposal) => JSON.stringify([p.treasury, toB64(encodeHostFunction(p.func)), toB64(encodeInvocation(p.root)), String(p.nonce), p.expirationLedger]);

/** Combine the approvals two members collected separately for the same proposal. */
export function mergeProposals(a: TreasuryProposal, b: TreasuryProposal): TreasuryProposal {
  if (core(a) !== core(b)) throw bad("These are two different proposals.");
  return withApprovals(a, b.approvals);
}

// ------------------------------------------------------------------- pass it on

const TEXT_PREFIX = "sbt1.";

/** The proposal as text for a link or file. Everything in it becomes public once it is carried out. */
export function encodeProposal(p: TreasuryProposal): string {
  const entry: AuthEntry = { credentials: { type: "address", address: p.treasury, nonce: p.nonce, expiration: p.expirationLedger, signature: { type: "void" } }, root: p.root };
  return TEXT_PREFIX + b64url(new TextEncoder().encode(JSON.stringify({
    f: toB64(encodeHostFunction(p.func)), e: toB64(encodeAuthEntry(entry)),
    a: p.approvals.map((a) => [toB64(encodeScVal(a.signer)), toB64(a.value), ...(a.entry ? [toB64(encodeAuthEntry(a.entry))] : [])]),
  })));
}

/**
 * Read a proposal someone sent you, against the treasury's current state. The
 * call is checked again and every approval's signature verified; a proposal
 * with an invalid approval is refused.
 */
export async function decodeProposal(text: string, state: TreasuryState, profile: TreasuryProfile = TREASURY_TESTNET): Promise<TreasuryProposal> {
  let p: TreasuryProposal;
  try {
    const t = text.trim();
    if (!t.startsWith(TEXT_PREFIX) || t.length > 200_000) throw new Error("format");
    const d = JSON.parse(new TextDecoder().decode(fromB64url(t.slice(TEXT_PREFIX.length)))) as { f: string; e: string; a: string[][] };
    const entry = decodeAuthEntry(fromB64(d.e));
    const func = decodeHostFunction(fromB64(d.f));
    if (entry.credentials.type !== "address" || func.kind !== "invoke" || entry.root.fn.kind !== "contract" || !Array.isArray(d.a) || d.a.length > 64) throw new Error("shape");
    // The call that runs must be the call that was approved.
    const called = encodeInvocation({ fn: { kind: "contract", call: func.call }, subs: entry.root.subs });
    if (!bytesEqual(called, encodeInvocation(entry.root))) throw new Error("call");
    p = {
      treasury: entry.credentials.address, func, root: entry.root, nonce: entry.credentials.nonce, expirationLedger: entry.credentials.expiration,
      approvals: d.a.map(([s, v, e]) => ({ signer: decodeScVal(fromB64(s!)), value: fromB64(v!), ...(e ? { entry: decodeAuthEntry(fromB64(e)) } : {}) })),
    };
  } catch (cause) {
    throw new PrivateError("INVALID_INPUT", "This approval request is damaged. Ask for it again.", { cause });
  }
  if (p.treasury !== state.address) throw bad("This proposal is for another treasury.");
  const { ruleIds } = inspect(state, p.root, profile);
  for (const a of p.approvals) if (!(await validApproval(p, a, ruleIds, profile))) throw bad("This request contains an approval that doesn't verify.");
  return withApprovals({ ...p, approvals: [] }, p.approvals);
}

// ------------------------------------------------------------------- status and execution

/** The answer of `proposalStatus`. */
export interface ProposalStatus {
  /** `done` comes from the ledger: this exact approval was used there. */
  state: "collecting" | "ready" | "done" | "expired";
  summary: ProposalSummary;
  /** Current members of the role, and whether each has approved. */
  signers: Array<{ signer: TreasurySigner; approved: boolean }>;
  /** Approvals still missing. Someone removed from the team no longer counts. */
  missing: number;
  expirationLedger: number;
  latestLedger: number;
}

/** Where a request stands: who approved, what is missing, and whether the ledger shows it was carried out. */
export async function proposalStatus(rpc: Rpc, p: TreasuryProposal, state: TreasuryState, profile: TreasuryProfile = TREASURY_TESTNET): Promise<ProposalStatus> {
  const w = new XdrWriter().u32(6);
  writeScAddress(w, p.treasury);
  // The host stores a used nonce as a temporary entry until the approval expires.
  w.u32(21).i64(p.nonce).u32(0);
  const [used, latest] = await Promise.all([
    rpc<{ entries?: unknown[] | null }>("getLedgerEntries", { keys: [toB64(w.bytes())] }),
    rpc<{ sequence: number }>("getLatestLedger", {}),
  ]);
  const { summary, team } = inspect(state, p.root, profile);
  const have = new Set(counted(p, team, profile).map((a) => toB64(encodeScVal(a.signer))));
  const signers = team.signers.map((signer) => ({ signer, approved: have.has(toB64(encodeScVal(signerVal(signer, profile)))) }));
  const missing = Math.max(0, team.threshold - have.size);
  const done = (used.entries?.length ?? 0) > 0;
  return {
    state: done ? "done" : latest.sequence >= p.expirationLedger ? "expired" : missing === 0 ? "ready" : "collecting",
    summary, signers, missing, expirationLedger: p.expirationLedger, latestLedger: latest.sequence,
  };
}

/** Approvals by current members: the contract refuses a payload naming anyone else. */
function counted(p: TreasuryProposal, team: TreasuryTeam, profile: TreasuryProfile): Approval[] {
  const members = new Set(team.signers.map((s) => toB64(encodeScVal(signerVal(s, profile)))));
  return p.approvals.filter((a) => members.has(toB64(encodeScVal(a.signer))));
}

/**
 * Signer map keys in the host's order, which compares contents, not XDR:
 * "Delegated" before "External", then the raw key bytes.
 */
function hostOrder(approvals: Approval[], profile: TreasuryProfile): Approval[] {
  const key = (a: Approval) => {
    const s = readSigner(a.signer, profile)!;
    return s.kind === "wallet" ? { rank: 0, raw: strkeyPayload(s.address)!.bytes } : { rank: 1, raw: s.keyData };
  };
  return approvals.map((a) => ({ a, k: key(a) })).sort((x, y) => {
    if (x.k.rank !== y.k.rank) return x.k.rank - y.k.rank;
    for (let i = 0; i < Math.min(x.k.raw.length, y.k.raw.length); i++) if (x.k.raw[i] !== y.k.raw[i]) return x.k.raw[i]! - y.k.raw[i]!;
    return x.k.raw.length - y.k.raw.length;
  }).map((x) => x.a);
}

/**
 * Carry out a proposal that has enough approvals. Anyone's wallet can submit;
 * it only pays the network fee. Resolves once Stellar confirms.
 */
export async function executeProposal(rpc: Rpc, p: TreasuryProposal, payer: Pick<StellarSigner, "address" | "signTransaction">, profile: TreasuryProfile = TREASURY_TESTNET): Promise<{ txHash: string; ledger: number }> {
  const state = await readTreasury(rpc, p.treasury, payer.address, profile);
  const status = await proposalStatus(rpc, p, state, profile);
  if (status.state === "done") throw new PrivateError("ALREADY_DONE", "This was already carried out. Nothing was sent.");
  if (status.state === "expired") throw new PrivateError("PROPOSAL_EXPIRED", "This request has expired. Make a new one. Nothing was sent.");
  if (status.state === "collecting") throw new PrivateError("APPROVALS_MISSING", `${status.missing} more approval${status.missing === 1 ? " is" : "s are"} needed. Nothing was sent.`);
  const { ruleIds, team } = inspect(state, p.root, profile);
  const approvals = counted(p, team, profile);
  const own: AuthEntry = {
    credentials: {
      type: "address", address: p.treasury, nonce: p.nonce, expiration: p.expirationLedger,
      signature: struct({ context_rule_ids: vec(ruleIds.map(u32)), signers: { type: "map", value: hostOrder(approvals, profile).map((a) => [a.signer, bytes(a.value)]) } }),
    },
    root: p.root,
  };
  const auth = [own, ...approvals.flatMap((a) => (a.entry ? [a.entry] : []))].map(encodeAuthEntry);
  const sequence = await accountSequence(rpc, payer.address);
  if (sequence === null) throw bad("The paying account doesn't exist on this network.");
  const tx = await assembleTransaction(rpc, { source: payer.address, sequence: sequence + 1n, func: p.func, auth });
  const signed = await payer.signTransaction(tx, { networkPassphrase: profile.networkPassphrase });
  const sent = await rpc<{ status: string; hash: string }>("sendTransaction", { transaction: signed });
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") throw new PrivateError("POOL_REFUSED", `The network refused this transaction (${sent.status}).`);
  const { ledger } = await waitForTransaction(rpc, sent.hash);
  return { txHash: sent.hash, ledger };
}
