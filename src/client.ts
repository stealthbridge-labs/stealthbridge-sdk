import type {Network,NetworkStatus,TransactionObservation,Readiness} from "./types.js";
import {validRecipientPresence,type RecipientPresence} from "./recipient-presence.js";
import {validClassicRecipientPresence,type ClassicRecipientPresence} from "./classic-recipient-presence.js";
import {canonicalMuxedAccountAddress,canonicalMuxedContractAddress,canonicalStellarAccountAddress,isContractAddress} from "./wallet.js";
import {validDependencyDiagnostics,type DependencyDiagnostics} from "./dependency-diagnostics.js";
import {validFeatureReadiness,type FeatureReadiness} from "./feature-readiness.js";

/** Settings of `StealthBridgeClient`. */
export interface ClientConfig {
 apiBaseUrl:string;
 network:Network;
 /** Custom fetch implementation; defaults to global fetch. */
 fetchImpl?:typeof fetch;
 /** Timeout for read-only API calls; defaults to 10s. */
 timeoutMs?:number;
 /** Maximum retry attempts for GET requests; defaults to 0 (no retries). */
 maxRetries?:number;
 /** Initial retry backoff in milliseconds; defaults to 100ms. */
 retryBackoffMs?:number;
}
/** Settings of `createBrowserBridgeClient`. */
export interface BrowserBridgeOptions {
 /**
  * Same-origin proxy base path.
  * Defaults to "/api/bridge". Must be an absolute path starting with "/" on the same origin.
  */
 basePath?:string;
 /** Custom fetch implementation; defaults to global fetch. */
 fetchImpl?:typeof fetch;
 /** Timeout for read-only API calls; defaults to 10s. */
 timeoutMs?:number;
 /** Maximum retry attempts for GET requests; defaults to 0 (no retries). */
 maxRetries?:number;
 /** Initial retry backoff in milliseconds; defaults to 100ms. */
 retryBackoffMs?:number;
}
/** Read-only request controls. Retryable GETs are opt-in, never payment commands. */
export interface RequestOptions {
 signal?:AbortSignal;
 /** Retries after HTTP 429, 502 or 503; zero by default, max two per request. */
 retries?:0|1|2;
}
/** Optional freshness threshold for a verified Stellar Testnet RPC observation. */
export interface FreshNetworkOptions extends RequestOptions { maxAgeSeconds?:number; }
/** The API answered with an error or with something unexpected. */
export class ApiError extends Error {
 constructor(public readonly status:number,public readonly path:string,
  public readonly code:string|null=null,public readonly traceId:string|null=null) {
  super("StealthBridge API returned HTTP "+status+" for "+path);this.name="ApiError";
 }
}
function object(value:unknown):value is Record<string,unknown>{
 return value!==null && typeof value==="object" && !Array.isArray(value);
}
function networkStatus(value:unknown):value is NetworkStatus{
 return object(value) && value.network==="testnet" &&
  value.passphrase==="Test SDF Network ; September 2015" &&
  value.source==="stellar-rpc" &&
  Number.isSafeInteger(value.protocol_version) && Number(value.protocol_version)>0 &&
  Number.isSafeInteger(value.ledger_sequence) && Number(value.ledger_sequence)>0 &&
  typeof value.ledger_hash==="string" && /^[0-9a-f]{64}$/i.test(value.ledger_hash) &&
  typeof value.ledger_closed_at_unix==="string" && /^[0-9]{1,20}$/.test(value.ledger_closed_at_unix);
}
function readiness(value:unknown):value is Readiness {
 return object(value)&&["ready","degraded"].includes(String(value.status)) &&
  ["connected","unavailable"].includes(String(value.stellar_rpc)) &&
  ["connected","schema-behind","unavailable","not-configured"].includes(String(value.database)) &&
  value.payments==="disabled" &&
  (value.status==="ready") ===
   (value.stellar_rpc==="connected"&&value.database==="connected");
}
function observation(value:unknown):value is TransactionObservation {
 return object(value)&&typeof value.hash==="string"&&/^[a-f0-9]{64}$/i.test(value.hash)&&
  ["SUCCESS","FAILED"].includes(String(value.status)) &&
  Number.isSafeInteger(value.ledger)&&typeof value.ledger==="number"&&value.ledger>0&&
  Number.isSafeInteger(value.latest_ledger)&&typeof value.latest_ledger==="number"&&value.latest_ledger>=value.ledger&&
  typeof value.closed_at_unix==="string"&&/^[0-9]{1,20}$/.test(value.closed_at_unix)&&
  value.source==="stellar-rpc";
}

const MAX_JSON_BYTES=65536;
/** Read-only client for StealthBridge's public API. It can't move money. */
export class StealthBridgeClient {
 private readonly base:string;
 private readonly transport:typeof fetch;
 private readonly timeoutMs:number;
 private readonly maxRetries:number;
 private readonly retryBackoffMs:number;

 constructor(config:ClientConfig) {
  if(config.network!=="testnet")throw new Error("Only Stellar testnet is supported");
  if(config.apiBaseUrl.startsWith("/")) {
   if(config.apiBaseUrl.startsWith("//")||config.apiBaseUrl.includes("?")||
      config.apiBaseUrl.includes("#")||config.apiBaseUrl.includes("@"))
    throw new Error("Same-origin API base path must not contain protocol specifiers, query parameters, fragments or credentials");
   this.base=config.apiBaseUrl.replace(/\/+$/,"");
  } else {
   const url=new URL(config.apiBaseUrl);
   if(!["https:","http:"].includes(url.protocol))throw new Error("Unsupported API URL protocol");
   if(url.protocol!=="https:"&&!["localhost","127.0.0.1"].includes(url.hostname))
    throw new Error("Non-local API connections must use HTTPS");
   if(url.username||url.password||url.hash||url.search)
    throw new Error("API URL must not contain credentials, fragments or query parameters");
   this.base=url.toString().replace(/\/$/,"");
  }
  this.transport=config.fetchImpl??fetch;
  const timeout=config.timeoutMs??10000;
  if(!Number.isSafeInteger(timeout)||timeout<100||timeout>60000)
   throw new Error("timeoutMs must be a whole number between 100 and 60000");
  this.timeoutMs=timeout;

  const maxRetries=config.maxRetries??0;
  if(!Number.isSafeInteger(maxRetries)||maxRetries<0||maxRetries>5)
   throw new Error("maxRetries must be a whole number between 0 and 5");
  this.maxRetries=maxRetries;

  const retryBackoffMs=config.retryBackoffMs??100;
  if(!Number.isSafeInteger(retryBackoffMs)||retryBackoffMs<0||retryBackoffMs>5000)
   throw new Error("retryBackoffMs must be a whole number between 0 and 5000");
  this.retryBackoffMs=retryBackoffMs;
 }
 private async read<T>(path:string,guard:(value:unknown)=>value is T,options:RequestOptions={}):Promise<T>{
  const attempts=options.retries??Math.min(this.maxRetries,2);
  if(!Number.isInteger(attempts)||attempts<0||attempts>2)
   throw new RangeError("GET retries must be an integer from 0 to 2");
  // The budget includes all retries, backoff and response streaming.
  const timeout=AbortSignal.timeout(this.timeoutMs);
  const signal=options.signal?AbortSignal.any([options.signal,timeout]):timeout;
  for(let attempt=0;;attempt++){
   signal.throwIfAborted();
   try{
    const response=await this.transport(this.base+path,{
     method:"GET",headers:{accept:"application/json"},cache:"no-store",signal,
    });
    if(!response.ok){
     const rawCode=response.headers.get("x-error-code");
     const rawTraceId=response.headers.get("x-request-id");
     const code=rawCode&&/^[A-Z][A-Z0-9_]{0,63}$/.test(rawCode)?rawCode:null;
     const traceId=rawTraceId&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(rawTraceId)?rawTraceId:null;
     await response.body?.cancel().catch(()=>{});
     throw new ApiError(response.status,path,code,traceId);
    }
    // Reject HTML error pages masquerading as successful API responses.
    // Some test transports omit the header; when present it must be JSON.
    const contentType=response.headers.get("content-type");
    if(contentType && !["application/json","application/problem+json"].includes(contentType.split(";")[0].trim().toLowerCase()))
     throw new ApiError(502,path);
    const declared=response.headers.get("content-length");
    if(declared!==null&&Number(declared)>MAX_JSON_BYTES)throw new ApiError(502,path);
    const raw=await this.readBoundedBody(response,signal,path);
    let parsed:unknown;
    try{parsed=JSON.parse(raw);}catch{throw new ApiError(502,path);}
    if(!guard(parsed))throw new ApiError(502,path);
    return parsed;
   }catch(error){
    if(signal.aborted)throw signal.reason;
    // Automatic retry is opt-in and limited to safe, idempotent GET reads.
    const recoverable=error instanceof ApiError && [429,502,503].includes(error.status);
    if(!recoverable||attempt>=attempts)throw error;
    await StealthBridgeClient.backoff(this.retryBackoffMs*(2**attempt),signal);
   }
  }
 }
 private async readBoundedBody(response:Response,signal:AbortSignal,path:string):Promise<string>{
  if(!response.body)return "";
  const reader=response.body.getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,body="";
  try{
   while(true){
    signal.throwIfAborted();
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>MAX_JSON_BYTES)throw new ApiError(502,path);
    body+=decoder.decode(value,{stream:true});
   }
   return body+decoder.decode();
  }finally{
   reader.releaseLock();
   // Closing stream when over budget avoids reading the remaining XDR/JSON.
   if(size>MAX_JSON_BYTES)void response.body.cancel().catch(()=>{});
  }
 }
 private static backoff(ms:number,signal:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{
   if(signal.aborted){reject(signal.reason);return;}
   const cleanup=()=>signal.removeEventListener("abort",abort);
   const abort=()=>{clearTimeout(timer);cleanup();reject(signal.reason);};
   const timer=setTimeout(()=>{cleanup();resolve();},ms);
   signal.addEventListener("abort",abort,{once:true});
  });
 }
 /** Live, bounded Testnet dependency diagnostics; never financial readiness. */
 dependencyDiagnostics(options?:RequestOptions):Promise<DependencyDiagnostics>{
  return this.read("/v1/diagnostics",
   (v):v is DependencyDiagnostics=>validDependencyDiagnostics(v,Math.floor(Date.now()/1000)),options);
 }
 /** Which optional features this deployment can actually run, from schema and configuration evidence. */
 featureReadiness(options?:RequestOptions):Promise<FeatureReadiness>{
  return this.read("/v1/diagnostics/features",
   (v):v is FeatureReadiness=>validFeatureReadiness(v,Math.floor(Date.now()/1000)),options);
 }
 /** Consent-based public G/M-account presence on Stellar Testnet. */
 classicRecipientPresence(address:string,options?:RequestOptions):Promise<ClassicRecipientPresence>{
  if(canonicalStellarAccountAddress(address)!==address&&canonicalMuxedAccountAddress(address)!==address)
   throw new TypeError("Invalid Stellar classic account address");
  return this.read("/v1/wallet/classic-recipient/"+address,
   (v):v is ClassicRecipientPresence=>validClassicRecipientPresence(v,address),options);
 }
 /** Minimal recipient presence (C or W underlying contract), never an executable hash or smart-account authority. */
 recipientPresence(address:string,options?:RequestOptions):Promise<RecipientPresence>{
  if(!isContractAddress(address)&&canonicalMuxedContractAddress(address)!==address)
   throw new TypeError("Invalid Stellar contract address");
  return this.read("/v1/wallet/recipient/"+address,
    (value):value is RecipientPresence=>validRecipientPresence(value,address),options);
 }
 /** Read dependency health, explicitly not evidence of live payment capability. */
 readiness(options?:RequestOptions):Promise<Readiness>{
  return this.read("/ready",readiness,options);
 }
 /** Whether the API answers. */
 health(options?:RequestOptions):Promise<{service:string;status:string}>{
  return this.read("/health",(v):v is {service:string;status:string}=>
   object(v)&&typeof v.service==="string"&&typeof v.status==="string",options);
 }
 /** The network as the API last saw it. Throws `ApiError` when the answer is not a complete Testnet observation. */
 network(options?:RequestOptions):Promise<NetworkStatus>{
  return this.read("/v1/network",networkStatus,options);
 }
 /** Require a live, recent Stellar ledger rather than merely valid JSON. */
 async liveNetwork(options:FreshNetworkOptions={}):Promise<NetworkStatus>{
  const maxAgeSeconds=options.maxAgeSeconds??180;
  if(!Number.isSafeInteger(maxAgeSeconds)||maxAgeSeconds<1||maxAgeSeconds>3600)
   throw new RangeError("maxAgeSeconds must be an integer from 1 to 3600");
  const status=await this.network(options);
  const closedAt=Number(status.ledger_closed_at_unix);
  const age=Math.floor(Date.now()/1000)-closedAt;
  if(!Number.isSafeInteger(closedAt)||age>maxAgeSeconds||age< -30)
   throw new ApiError(503,"/v1/network","STALE_LEDGER");
  return status;
 }
 /** Public transaction status read from Stellar RPC: the only source for "confirmed". */
 transaction(hash:string,options?:RequestOptions):Promise<TransactionObservation>{
  if(!/^[a-f0-9]{64}$/i.test(hash))
    throw new TypeError("Transaction hash must be exactly 64 hexadecimal characters");
  return this.read("/v1/transactions/"+hash.toLowerCase(),
   (value):value is TransactionObservation=>observation(value)&&
    value.hash.toLowerCase()===hash.toLowerCase(),options);
 }
}

/**
 * Browser-safe factory for a same-origin proxy (`basePath`, default `/api/bridge`).
 * Keeps upstream endpoints server-only. Read-only: this client never signs,
 * proves or submits anything.
 */
export function createBrowserBridgeClient(options: BrowserBridgeOptions = {}): StealthBridgeClient {
 const basePath = options.basePath ?? "/api/bridge";
 if (!basePath.startsWith("/") || basePath.startsWith("//")) {
  throw new Error("Same-origin API base path must start with a single '/'");
 }
 const config: ClientConfig = { apiBaseUrl: basePath, network: "testnet" };
 // With exactOptionalPropertyTypes, omit absent settings rather than passing undefined.
 if (options.fetchImpl !== undefined) config.fetchImpl = options.fetchImpl;
 if (options.timeoutMs !== undefined) config.timeoutMs = options.timeoutMs;
 if (options.maxRetries !== undefined) config.maxRetries = options.maxRetries;
 if (options.retryBackoffMs !== undefined) config.retryBackoffMs = options.retryBackoffMs;
 return new StealthBridgeClient(config);
}

/** Same as `createBrowserBridgeClient`. */
export const createSameOriginBridgeClient = createBrowserBridgeClient;
/** Same as `createBrowserBridgeClient`. */
export const createBridgeClient = createBrowserBridgeClient;
