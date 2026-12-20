import { canonicalStellarAccountAddress, parseStellarAddress } from "./wallet.js";

/** Where a saved recipient is used. */
export type BeneficiaryFlow = "personal" | "business";
/** The kind of address saved. */
export type BeneficiaryRecipientKind =
  | "classic"
  | "muxed-classic"
  | "contract"
  | "muxed-contract";

/** A recipient to save. */
export interface UpsertBeneficiaryInput {
  id: string;
  recipient_address: string;
  label: string;
  flow: BeneficiaryFlow;
}

/** A saved recipient. */
export interface AccountBeneficiary {
  id: string;
  recipient_address: string;
  recipient_kind: BeneficiaryRecipientKind;
  label: string;
  flow: BeneficiaryFlow;
  created_at_unix: number;
  updated_at_unix: number;
}

/** The account's saved recipients. */
export interface BeneficiaryDirectory {
  schema_version: 1;
  network: "testnet";
  source: "neon-account-beneficiaries";
  account_address: string;
  items: AccountBeneficiary[];
  identity_verified: false;
  payment_execution_enabled: false;
}

const UUID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const KINDS = new Set<string>(["classic", "muxed-classic", "contract", "muxed-contract"]);

const exactKeys = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

/** Whether this can be a saved recipient's name. */
export function validBeneficiaryLabel(label: unknown): label is string {
  if (typeof label !== "string") return false;
  const len = [...label].length;
  return (
    len > 0 &&
    len <= 48 &&
    label.trim() === label &&
    !/[<>\u0000-\u001f\u007f]/.test(label)
  );
}

/** Whether this recipient can be saved. */
export function validUpsertBeneficiaryInput(input: unknown): input is UpsertBeneficiaryInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const v = input as Record<string, unknown>;
  return (
    exactKeys(v, ["id", "recipient_address", "label", "flow"]) &&
    typeof v.id === "string" &&
    UUID_RE.test(v.id) &&
    typeof v.recipient_address === "string" &&
    parseStellarAddress(v.recipient_address) !== null &&
    validBeneficiaryLabel(v.label) &&
    (v.flow === "personal" || v.flow === "business")
  );
}

/** Whether this is a complete saved recipient. */
export function validBeneficiaryRecord(item: unknown): item is AccountBeneficiary {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const v = item as Record<string, unknown>;
  if (
    !exactKeys(v, [
      "id",
      "recipient_address",
      "recipient_kind",
      "label",
      "flow",
      "created_at_unix",
      "updated_at_unix",
    ])
  ) {
    return false;
  }
  const parsedAddr =
    typeof v.recipient_address === "string" ? parseStellarAddress(v.recipient_address) : null;
  return (
    typeof v.id === "string" &&
    UUID_RE.test(v.id) &&
    parsedAddr !== null &&
    typeof v.recipient_kind === "string" &&
    KINDS.has(v.recipient_kind) &&
    parsedAddr.kind === v.recipient_kind &&
    validBeneficiaryLabel(v.label) &&
    (v.flow === "personal" || v.flow === "business") &&
    typeof v.created_at_unix === "number" &&
    Number.isSafeInteger(v.created_at_unix) &&
    v.created_at_unix > 0 &&
    typeof v.updated_at_unix === "number" &&
    Number.isSafeInteger(v.updated_at_unix) &&
    v.updated_at_unix >= v.created_at_unix
  );
}

/** Whether the API's answer is a complete list of saved recipients for this account. */
export function validBeneficiaryDirectory(
  data: unknown,
  accountAddress: string,
): data is BeneficiaryDirectory {
  const canonicalOwner = canonicalStellarAccountAddress(accountAddress);
  if (!canonicalOwner || !data || typeof data !== "object" || Array.isArray(data)) return false;
  const v = data as Record<string, unknown>;
  return (
    exactKeys(v, [
      "schema_version",
      "network",
      "source",
      "account_address",
      "items",
      "identity_verified",
      "payment_execution_enabled",
    ]) &&
    v.schema_version === 1 &&
    v.network === "testnet" &&
    v.source === "neon-account-beneficiaries" &&
    v.account_address === canonicalOwner &&
    v.identity_verified === false &&
    v.payment_execution_enabled === false &&
    Array.isArray(v.items) &&
    v.items.length <= 25 &&
    v.items.every(validBeneficiaryRecord)
  );
}

/** The signed-in account's saved recipients. */
export async function listAccountBeneficiaries(
  accountAddress: string,
  signal?: AbortSignal,
): Promise<BeneficiaryDirectory> {
  const response = await fetch("/api/account/beneficiaries", {
    method: "GET",
    cache: "no-store",
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw Error("Saved beneficiaries are unavailable.");
  const data: unknown = await response.json();
  if (!validBeneficiaryDirectory(data, accountAddress)) {
    throw Error("Beneficiaries response failed strict verification.");
  }
  return data;
}

/** Saves or renames a recipient. */
export async function saveAccountBeneficiary(
  accountAddress: string,
  input: UpsertBeneficiaryInput,
): Promise<BeneficiaryDirectory> {
  if (!validUpsertBeneficiaryInput(input)) {
    throw new TypeError("Invalid beneficiary details or Stellar address.");
  }
  const response = await fetch("/api/account/beneficiaries", {
    method: "PUT",
    cache: "no-store",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw Error("Could not save beneficiary.");
  const data: unknown = await response.json();
  if (!validBeneficiaryDirectory(data, accountAddress)) {
    throw Error("Saved beneficiaries response failed verification.");
  }
  return data;
}

/** Removes a saved recipient. */
export async function removeAccountBeneficiary(
  accountAddress: string,
  id: string,
): Promise<BeneficiaryDirectory> {
  if (!UUID_RE.test(id)) throw new TypeError("Invalid beneficiary identifier.");
  const response = await fetch("/api/account/beneficiaries", {
    method: "DELETE",
    cache: "no-store",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!response.ok) throw Error("Could not remove beneficiary.");
  const data: unknown = await response.json();
  if (!validBeneficiaryDirectory(data, accountAddress)) {
    throw Error("Removed beneficiaries response failed verification.");
  }
  return data;
}
