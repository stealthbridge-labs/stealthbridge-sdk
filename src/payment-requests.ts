/**
 * Request-side contract for passkey payments: idempotency keys, replay
 * responses and the backend's stable error codes.
 *
 * A prepare request may carry a client-chosen `idempotency_key`. Retrying the
 * same request with the same key returns the same payment (HTTP 200,
 * `replayed: true`) instead of creating a second one; reusing the key for
 * different details is refused with `IDEMPOTENCY_CONFLICT`. A replay of a
 * payment that is still awaiting approval carries the same challenge, so a
 * retried client signs exactly what it would have signed the first time.
 * Keys are only honoured when the backend reports `payment_lifecycle: "active"`
 * (see `validFeatureReadiness`).
 */
import {validPreparedPayment,type PaymentStatus,type PreparedPayment} from "./smart-account-payments.js";

/** 16-64 URL-safe characters, matching the backend's check exactly. */
export function validIdempotencyKey(key:unknown):key is string {
 return typeof key==="string"&&/^[A-Za-z0-9_-]{16,64}$/.test(key);
}
/** A fresh key: 32 hex characters from the platform CSPRNG. Create one per payment the customer starts, and reuse it for every retry of that payment. */
export function newIdempotencyKey():string {
 const b=new Uint8Array(16);
 globalThis.crypto.getRandomValues(b);
 return Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
}

export interface PrepareRequest {
 action:"prepare";contract_address:string;destination:string;asset:string;
 amount_stroops:number;idempotency_key?:string;
}
/** Builds the exact prepare body the backend accepts (unknown fields are refused server-side). */
export function prepareRequest(input:Omit<PrepareRequest,"action">):PrepareRequest {
 if(input.idempotency_key!==undefined&&!validIdempotencyKey(input.idempotency_key))
  throw new TypeError("idempotency_key must be 16-64 URL-safe characters");
 if(!Number.isSafeInteger(input.amount_stroops)||input.amount_stroops<=0)
  throw new TypeError("amount_stroops must be a positive integer");
 const {contract_address,destination,asset,amount_stroops,idempotency_key}=input;
 return {action:"prepare",contract_address,destination,asset,amount_stroops,
  ...(idempotency_key===undefined?{}:{idempotency_key})};
}

/** The earlier payment for a repeated key. Only a `prepared` replay can be signed. */
export type PaymentReplay=
 |(PreparedPayment&{replayed:true})
 |{replayed:true;id:string;status:Exclude<PaymentStatus,"prepared">;contract_address:string;
   destination:string;asset:string;asset_contract:string;amount_stroops:number;
   fee_estimate_stroops:number;tx_hash:string|null;ledger:number|null;error_code:string|null};

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const C=/^C[A-Z2-7]{55}$/,GC=/^[GC][A-Z2-7]{55}$/,HEX64=/^[0-9a-f]{64}$/;
const posInt=(v:unknown)=>Number.isSafeInteger(v)&&(v as number)>0;
const LATER=["submitting","submitted","confirmed","failed","expired"];

export function validPaymentReplay(v:unknown):v is PaymentReplay {
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 const r=v as Record<string,unknown>;
 if(r.replayed!==true)return false;
 if(r.status==="prepared"){
  // Same fields as a fresh prepare plus the replay facts it echoes.
  const {replayed:_r,tx_hash,ledger,error_code,...prepared}=r;
  return tx_hash===null&&ledger===null&&error_code===null&&validPreparedPayment(prepared);
 }
 const confirmed=r.status==="confirmed";
 return typeof r.id==="string"&&UUID.test(r.id)&&LATER.includes(String(r.status))&&
  typeof r.contract_address==="string"&&C.test(r.contract_address)&&
  typeof r.destination==="string"&&GC.test(r.destination)&&
  typeof r.asset==="string"&&typeof r.asset_contract==="string"&&C.test(r.asset_contract)&&
  posInt(r.amount_stroops)&&Number.isSafeInteger(r.fee_estimate_stroops)&&
  (r.tx_hash===null||(typeof r.tx_hash==="string"&&HEX64.test(r.tx_hash)))&&
  (r.ledger===null||posInt(r.ledger))&&
  // A confirmed replay must name the transaction and ledger that prove it.
  (!confirmed||(typeof r.tx_hash==="string"&&posInt(r.ledger)))&&
  (r.error_code===null||typeof r.error_code==="string")&&
  // No signing material outside the prepared state.
  !("challenge" in r)&&!("authorization_preimage_xdr" in r);
}

/** Stable backend error codes for `/v1/account/smart-accounts/payments` (append-only). */
export const PAYMENT_ERROR_CODES=[
 "ASSET_NOT_SUPPORTED","AUTHORIZATION_EXPIRED","IDEMPOTENCY_CONFLICT","INVALID_ASSERTION",
 "INVALID_IDEMPOTENCY_KEY","INVALID_PAYMENT","NETWORK_UNAVAILABLE","PAYMENT_NOT_PENDING",
 "PAYMENTS_NOT_CONFIGURED","PAYMENT_WOULD_FAIL","REJECTED_BY_ACCOUNT","RELAYER_BUSY",
 "REPLAYED_REQUEST","SMART_ACCOUNT_NOT_FOUND","SUBMISSION_REJECTED","UNEXPECTED_AUTHORIZATION",
] as const;
export type PaymentErrorCode=typeof PAYMENT_ERROR_CODES[number];
export const isPaymentErrorCode=(c:unknown):c is PaymentErrorCode=>
 typeof c==="string"&&(PAYMENT_ERROR_CODES as readonly string[]).includes(c);
