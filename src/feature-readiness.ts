/**
 * Per-feature readiness from `GET /v1/diagnostics/features`.
 *
 * `/ready` says the process is healthy; it does not say whether an optional
 * migration was applied or a flag-gated feature is on. This body answers that
 * per feature, derived by the backend from the live schema and configuration.
 * It is an observation, never an authorization.
 */
export type SchemaFeatureState="active"|"schema-missing"|"database-unavailable";
/** A feature's state, including switched off by the operator. */
export type FlaggedFeatureState=SchemaFeatureState|"disabled";
/** Which optional services StealthBridge's API has ready. */
export interface FeatureReadiness {
 schema_version:2;network:"testnet";observed_at_unix:number;
 features:{
  /** Saved recipients: the server flag AND the table, never either alone. */
  account_beneficiaries:FlaggedFeatureState;
  /** A fee-sponsoring relayer is configured for the narrowly scoped calls. */
  relay:"configured"|"not-configured";
  /**
   * "testnet": the Personal shielded-pool rail may run with test assets.
   * Proving and submission happen on the client; this is not a server capability.
   * Anything that claims mainnet or real value is rejected.
   */
  private_payments:"testnet"|"unavailable";
 };
}
const SCHEMA=["active","schema-missing","database-unavailable"];
const exact=(v:Record<string,unknown>,keys:string[])=>
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const has=(v:Record<string,unknown>,keys:string[])=>keys.every(k=>Object.hasOwn(v,k));
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
/**
 * Reject stale, mainnet or real-value bodies. Feature keys this SDK does not
 * know are ignored so the backend can add features without breaking
 * published SDKs; every known feature stays required and strictly checked.
 */
export function validFeatureReadiness(value:unknown,nowUnix:number):value is FeatureReadiness {
 if(!obj(value)||!Number.isSafeInteger(nowUnix)||nowUnix<=0)return false;
 if(!exact(value,["schema_version","network","observed_at_unix","features"]))return false;
 const f=value.features;
 if(!obj(f)||!has(f,["account_beneficiaries","relay","private_payments"]))return false;
 const at=value.observed_at_unix;
 return value.schema_version===2&&value.network==="testnet"&&
  Number.isSafeInteger(at)&&Number(at)>0&&nowUnix-Number(at)>=-30&&nowUnix-Number(at)<=120&&
  [...SCHEMA,"disabled"].includes(String(f.account_beneficiaries))&&
  ["configured","not-configured"].includes(String(f.relay))&&
  ["testnet","unavailable"].includes(String(f.private_payments));
}
