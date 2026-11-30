/**
 * Per-feature readiness from `GET /v1/diagnostics/features`.
 *
 * `/ready` says the process is healthy; it does not say whether an optional
 * migration was applied or a flag-gated feature is on. This body answers that
 * per feature, derived by the backend from the live schema and configuration.
 * It is an observation, never an authorization: a feature reported "active"
 * still requires a signed-in account and the customer's own approval.
 */
export type SchemaFeatureState="active"|"schema-missing"|"database-unavailable";
export type FlaggedFeatureState=SchemaFeatureState|"disabled";
export interface FeatureReadiness {
 schema_version:1;network:"testnet";observed_at_unix:number;
 features:{
  /** Idempotent prepare and the event outbox (migration 202611290001). */
  payment_lifecycle:SchemaFeatureState;
  /** Saved recipients: the server flag AND the table, never either alone. */
  account_beneficiaries:FlaggedFeatureState;
  /** Maker-checker business payments: the server flag AND migration 202612010001. */
  business_payments:FlaggedFeatureState;
  /** A relayer is configured, so passkey payments can be prepared at all. */
  smart_account_payments:"configured"|"not-configured";
  /** Both private rails are NO_GO; no other value is accepted. */
  private_payments:"unavailable";
 };
}
const SCHEMA=["active","schema-missing","database-unavailable"];
const exact=(v:Record<string,unknown>,keys:string[])=>
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
/** Reject stale, extended, mainnet or privacy-claiming bodies. */
export function validFeatureReadiness(value:unknown,nowUnix:number):value is FeatureReadiness {
 if(!obj(value)||!Number.isSafeInteger(nowUnix)||nowUnix<=0)return false;
 if(!exact(value,["schema_version","network","observed_at_unix","features"]))return false;
 const f=value.features;
 if(!obj(f)||!exact(f,["payment_lifecycle","account_beneficiaries","business_payments","smart_account_payments","private_payments"]))return false;
 const at=value.observed_at_unix;
 return value.schema_version===1&&value.network==="testnet"&&
  Number.isSafeInteger(at)&&Number(at)>0&&nowUnix-Number(at)>=-30&&nowUnix-Number(at)<=120&&
  SCHEMA.includes(String(f.payment_lifecycle))&&
  [...SCHEMA,"disabled"].includes(String(f.account_beneficiaries))&&
  [...SCHEMA,"disabled"].includes(String(f.business_payments))&&
  ["configured","not-configured"].includes(String(f.smart_account_payments))&&
  f.private_payments==="unavailable";
}
