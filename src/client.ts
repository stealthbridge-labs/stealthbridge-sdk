import {validSmartAccountKitSnapshot,type SmartAccountKitSnapshot} from "./smart-account-kit.js";
import {validPlatformCatalog, type PlatformCatalog} from "./platform.js";
import {validGovernanceRelease, type GovernanceRelease} from "./governance-release.js";
import {validGovernanceCode, type GovernanceCodeObservation} from "./governance-code.js";
import {validGovernanceAdministrator, type GovernanceAdministratorObservation} from "./governance-administrator.js";
import {validGovernanceSnapshot,type GovernanceSnapshot} from "./governance-snapshot.js";
import type {Capabilities,Corridor,Network,NetworkStatus,TransactionObservation,CorridorPage,LedgerCheckpoint,Readiness,ContractDiscovery,PublicSorobanInterface} from "./types.js";
import {assertActivityFilters,validateActivityPage,isContractStrKey} from "./observer-activity.js";
import {validContractObservation,type ContractObservation} from "./contract-observation.js";
import {validRecipientPresence,type RecipientPresence} from "./recipient-presence.js";
import {validClassicRecipientPresence,type ClassicRecipientPresence} from "./classic-recipient-presence.js";
import {canonicalMuxedAccountAddress,canonicalMuxedContractAddress,canonicalStellarAccountAddress} from "./wallet.js";
import {validObserverSchema,type ObserverSchema} from "./observer-schema.js";
import {validDependencyDiagnostics,type DependencyDiagnostics} from "./dependency-diagnostics.js";
import {validFeatureReadiness,type FeatureReadiness} from "./feature-readiness.js";
import {validCorridorPreflight,type CorridorPreflight} from "./corridor-preflight.js";
import {assertBusinessRouteIds,validCorridorBatch,type CorridorBatch} from "./business-batch.js";
import {validCorridorBatchPreflight,type CorridorBatchPreflight} from "./business-batch-preflight.js";
import type {ActivityFilters,PublicActivityPage} from "./observer-activity.js";

export interface ClientConfig {
 apiBaseUrl:string;
 network:Network;
 fetchImpl?:typeof fetch;
 /** Timeout for read-only API calls; defaults to 10s. */
 timeoutMs?:number;
 /** Maximum retry attempts for GET requests; defaults to 0 (no retries). */
 maxRetries?:number;
 /** Initial retry backoff in milliseconds; defaults to 100ms. */
 retryBackoffMs?:number;
}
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
/** Optional public catalog filters: metadata only, not settlement eligibility. */
export interface CorridorFilterOptions {
 originCountry?:string;
 destinationCountry?:string;
 privacyRail?:"confidential-token"|"private-payments";
}
export interface CorridorPageOptions extends RequestOptions, CorridorFilterOptions { after?:string; limit?:number; }
/** Hard-capped iteration: protects UI services from unbounded catalog scans. */
export interface CorridorScanOptions extends RequestOptions, CorridorFilterOptions { pageSize?:number; maxPages?:number; }

export class ApiError extends Error {
 constructor(public readonly status:number,public readonly path:string,
  public readonly code:string|null=null,public readonly traceId:string|null=null) {
  super("StealthBridge API returned HTTP "+status+" for "+path);this.name="ApiError";
 }
}
function object(value:unknown):value is Record<string,unknown>{
 return value!==null && typeof value==="object" && !Array.isArray(value);
}
/** Do not interpret a method inventory as proof of an on-chain instance. */
function sourceInterface(value:unknown):value is PublicSorobanInterface {
 if(!object(value)||value.schemaVersion!==1||value.network!=="testnet"||
    value.status!=="source-interface-only"||
    value.disclaimer!=="Soroban source method inventory only; not proof of deployed contracts or private transfers"||
    !object(value.contracts))return false;
 const expected={
  "corridor-registry":{
   source:"contracts/corridor-registry/src/lib.rs",
   reads:["get_admin","pending_admin","is_paused","is_enabled"],
   writes:["propose_admin","cancel_admin_proposal","accept_admin","set_paused","set_enabled"],
  },
  "governance-gate":{
   source:"contracts/governance-gate/src/lib.rs",
   reads:["get_admin","corridor_registry","policy_registry","public_flags_allow"],
   writes:[],
  },
  "policy-registry":{
   source:"contracts/policy-registry/src/lib.rs",
   reads:["admin","pending_admin","is_paused","get_rule","is_effective"],
   writes:["propose_admin","cancel_admin_proposal","accept_admin","set_paused","set_rule"],
  },
 } as const;
 if(Object.keys(value.contracts).sort().join(",")!==Object.keys(expected).sort().join(","))return false;
 for(const [name,definition] of Object.entries(expected)){
  const row=value.contracts[name];
  if(!object(row)||!object(row.reads)||!Array.isArray(row.writes)||row.source!==definition.source)
   return false;
  if(Object.keys(row.reads).sort().join(",")!==[...definition.reads].sort().join(",")||
     row.writes.some((method:unknown)=>typeof method!=="string")||
     [...row.writes].sort().join(",")!==[...definition.writes].sort().join(","))
   return false;
  for(const method of definition.reads){
   const item=row.reads[method];
   if(!object(item)||!Array.isArray(item.args)||
      !item.args.every((arg:unknown)=>typeof arg==="string")||
      typeof item.returns!=="string")return false;
  }
  if(name==="governance-gate"){
   const guard=row.reads.public_flags_allow;
   if(!object(guard)||!Array.isArray(guard.args)||
      guard.args.length!==2||guard.args[0]!=="String"||
      guard.args[1]!=="String"||guard.returns!=="bool")return false;
  }
 }
 return true;
}
/** Distinguishes upstream manifest claims from independently proven execution. */
function canonicalUndeployedManifest(value:unknown):boolean{
 if(!object(value)||value.schemaVersion!==1||value.network!=="testnet"||
    value.status!=="not-deployed"||value.verified!==false||!object(value.contractAddresses)||
    Object.keys(value.contractAddresses).length!==0||!object(value.assetIssuers)||
    Object.keys(value.assetIssuers).length!==0||!Array.isArray(value.txHashes)||value.txHashes.length!==0||
    (value.notes!==undefined&&typeof value.notes!=="string"))return false;
 const required=["schemaVersion","network","status","verified","contractAddresses","assetIssuers","txHashes"];
 return required.every(key=>Object.hasOwn(value,key))&&Object.keys(value).every(key=>[...required,"notes"].includes(key));
}
function contractDiscovery(value:unknown):value is ContractDiscovery{
 if(!object(value)||value.network!=="testnet" ||
    value.source!=="stealthbridge-contracts/deployments/testnet/manifest.json" ||
    value.on_chain_verified!==false || value.payment_execution_enabled!==false ||
    !sourceInterface(value.public_interface))
   return false;
 return canonicalUndeployedManifest(value.manifest);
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
function ledgerCheckpoint(value:unknown):value is LedgerCheckpoint {
 return object(value)&&Number.isSafeInteger(value.ledger_sequence)&&
  typeof value.ledger_sequence==="number"&&value.ledger_sequence>0&&
  typeof value.ledger_hash==="string"&&/^[0-9a-f]{64}$/i.test(value.ledger_hash)&&
  typeof value.ledger_closed_at_unix==="string"&&/^[0-9]{1,20}$/.test(value.ledger_closed_at_unix)&&
  value.source==="stellar-rpc";
}
function readiness(value:unknown):value is Readiness {
 return object(value)&&["ready","degraded"].includes(String(value.status)) &&
  ["connected","unavailable"].includes(String(value.stellar_rpc)) &&
  ["connected","unavailable","not-configured"].includes(String(value.database)) &&
  value.payments==="disabled" &&
  (value.status==="ready") ===
   (value.stellar_rpc==="connected"&&value.database==="connected");
}
function capabilities(value:unknown):value is Capabilities{
 return object(value) && ["payments_enabled","confidential_token_verified",
  "private_payments_verified","fiat_payouts_enabled"].every(k=>value[k]===false);
}
function corridor(value:unknown):value is Corridor {
 return object(value)&&typeof value.id==="string"&&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value.id)&&
  typeof value.origin_country==="string"&&/^[A-Z]{2}$/.test(value.origin_country)&&
  typeof value.destination_country==="string"&&/^[A-Z]{2}$/.test(value.destination_country)&&
  value.origin_country!==value.destination_country&&
  typeof value.asset_code==="string"&&/^[a-zA-Z0-9_:-]{1,64}$/.test(value.asset_code)&&
  (value.asset_issuer===null||(typeof value.asset_issuer==="string"&&
   value.asset_issuer.length>0&&value.asset_issuer.length<=128))&&
  ["confidential-token","private-payments"].includes(String(value.privacy_rail));
}
function observation(value:unknown):value is TransactionObservation {
 return object(value)&&typeof value.hash==="string"&&/^[a-f0-9]{64}$/i.test(value.hash)&&
  ["SUCCESS","FAILED"].includes(String(value.status)) &&
  Number.isSafeInteger(value.ledger)&&typeof value.ledger==="number"&&value.ledger>0&&
  Number.isSafeInteger(value.latest_ledger)&&typeof value.latest_ledger==="number"&&value.latest_ledger>=value.ledger&&
  typeof value.closed_at_unix==="string"&&/^[0-9]{1,20}$/.test(value.closed_at_unix)&&
  value.source==="stellar-rpc";
}

/** Narrow the untrusted backend payload before ordering/cursor checks. */
function corridorPageValid(value:unknown,limit:number,after?:string,filters:CorridorFilterOptions={}):value is CorridorPage{
 if(!object(value)||!Array.isArray(value.items)||value.items.length>limit ||
    !value.items.every(corridor))return false;
 const items:Corridor[]=value.items;
 const cursor=value.next_cursor;
 if(cursor!==null&&(typeof cursor!=="string"||
   !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(cursor)))return false;
 if(cursor!==null&&(items.length===0 ||
   cursor.toLowerCase()!==items[items.length-1].id.toLowerCase()))return false;
 return items.every((item,index)=> (index===0 ||
   items[index-1].id.toLowerCase()<item.id.toLowerCase()) &&
   (after===undefined||item.id.toLowerCase()>after.toLowerCase()) &&
   (filters.originCountry===undefined||item.origin_country===filters.originCountry) &&
   (filters.destinationCountry===undefined||item.destination_country===filters.destinationCountry) &&
   (filters.privacyRail===undefined||item.privacy_rail===filters.privacyRail));
}
const MAX_JSON_BYTES=65536;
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
 /** Query product scope without acquiring payment authority. */
 platformModules(options?:RequestOptions):Promise<PlatformCatalog>{
  return this.read("/v1/platform/modules",validPlatformCatalog,options);
 }
 /** Read the authoritative *undeployed* contract snapshot, never a claimed payout. */
 contracts(options?:RequestOptions):Promise<ContractDiscovery>{
  return this.read("/v1/contracts",contractDiscovery,options);
 }
 /** Observe stored current administrators; never imply signer control or custody. */
 governanceAdministrator(options?:RequestOptions):Promise<GovernanceAdministratorObservation>{
  return this.read("/v1/governance/admin",validGovernanceAdministrator,options);
 }
 /** Read the current TESTNET contract instance executable hashes, not user funds. */
 governanceCode(options?:RequestOptions):Promise<GovernanceCodeObservation>{
  return this.read("/v1/governance/code",validGovernanceCode,options);
 }
 /** Public Testnet deployment receipts; explicitly not fresh WASM or signing authority. */
 governanceRelease(options?:RequestOptions):Promise<GovernanceRelease>{
  return this.read("/v1/governance/release",validGovernanceRelease,options);
 }
 /** Single-ledger public governance observations. Never permits payment execution. */
 governanceSnapshot(options?:RequestOptions):Promise<GovernanceSnapshot>{
  return this.read("/v1/governance/snapshot",validGovernanceSnapshot,options);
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
 /** Read-only SQLx schema diagnostic; never evidence of a running worker. */
 observerSchema(options?:RequestOptions):Promise<ObserverSchema>{
  return this.read("/v1/observer/schema",validObserverSchema,options);
 }
 /** Public upstream artifact health; never customer deployment or payment authority. */
 smartAccountKit(options?:RequestOptions):Promise<SmartAccountKitSnapshot>{
  return this.read("/v1/wallet/smart-account-kit",validSmartAccountKitSnapshot,options);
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
  if(!isContractStrKey(address)&&canonicalMuxedContractAddress(address)!==address)
   throw new TypeError("Invalid Stellar contract address");
  return this.read("/v1/wallet/recipient/"+address,
    (value):value is RecipientPresence=>validRecipientPresence(value,address),options);
 }
 contractObservation(address:string,options?:RequestOptions):Promise<ContractObservation>{
  if(!isContractStrKey(address))throw new TypeError("Use a checksummed Stellar C-address.");
  return this.read("/v1/wallet/contracts/"+address,
   (value):value is ContractObservation=>validContractObservation(value,address),options);
 }
 /** Last persisted opt-in observer head. 404 means no checkpoint, not a fictional ledger. */
 observerHead(options?:RequestOptions):Promise<LedgerCheckpoint>{
  return this.read("/v1/observer",ledgerCheckpoint,options);
 }
 /** Bounded, historical PUBLIC Soroban event identifiers from the read-only journal.
  * Never treats an event as a verified private transfer, payout or proof.
  */
 observerActivity(options:ActivityFilters&RequestOptions={}):Promise<PublicActivityPage>{
  const limit=assertActivityFilters(options);
  const params=new URLSearchParams({limit:String(limit)});
  if(options.contractId)params.set("contract_id",options.contractId);
  if(options.before)params.set("before",options.before);
  const filters:ActivityFilters={limit,...(options.contractId?{contractId:options.contractId}:{}),
   ...(options.before?{before:options.before}:{})};
  return this.read("/v1/observer/activity?"+params,
    (value):value is PublicActivityPage=>validateActivityPage(value,filters),options);
 }
 /** Read dependency health, explicitly not evidence of live payment capability. */
 readiness(options?:RequestOptions):Promise<Readiness>{
  return this.read("/ready",readiness,options);
 }
 health(options?:RequestOptions):Promise<{service:string;status:string}>{
  return this.read("/health",(v):v is {service:string;status:string}=>
   object(v)&&typeof v.service==="string"&&typeof v.status==="string",options);
 }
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
 capabilities(options?:RequestOptions):Promise<Capabilities>{
  return this.read("/v1/capabilities",capabilities,options);
 }
 corridors(options?:RequestOptions):Promise<Corridor[]>{
  return this.read("/v1/corridors",(v):v is Corridor[]=>
   Array.isArray(v)&&v.length<=10000&&v.every(corridor),options);
 }
 /** Bounded keyset pagination; cursor comes only from a real API response. */
 corridorsPage(options:CorridorPageOptions={}):Promise<CorridorPage>{
  const limit=options.limit??25;
  if(!Number.isInteger(limit)||limit<1||limit>100)
   throw new RangeError("Page limit must be between 1 and 100");
  const after=options.after;
  if(after!==undefined&&!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(after))
   throw new TypeError("Cursor must be a UUID returned by the corridor API");
  for(const country of [options.originCountry,options.destinationCountry]){
   if(country!==undefined&&!/^[A-Z]{2}$/.test(country))
    throw new TypeError("Corridor country filters must be uppercase two-letter codes");
  }
  if(options.privacyRail!==undefined&&
     !["confidential-token","private-payments"].includes(options.privacyRail))
   throw new TypeError("Unsupported corridor privacy-rail metadata filter");
  const params=new URLSearchParams({limit:String(limit)});
  if(after)params.set("after",after.toLowerCase());
  if(options.originCountry!==undefined)params.set("origin_country",options.originCountry);
  if(options.destinationCountry!==undefined)params.set("destination_country",options.destinationCountry);
  if(options.privacyRail!==undefined)params.set("privacy_rail",options.privacyRail);
  return this.read("/v1/corridors/page?"+params.toString(),
   (value):value is CorridorPage=>corridorPageValid(value,limit,after,options),options);
 }

 /**
  * Iterate verified, actual operator-configured corridor pages, with a hard
  * upper bound and a replay/loop guard. The caller owns cancellation.
  *
  * This does NOT establish a live payment provider or available liquidity.
  */
 async *scanCorridors(options:CorridorScanOptions={}):AsyncGenerator<Corridor,void,void>{
  const pageSize=options.pageSize??25,maxPages=options.maxPages??20;
  if(!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>100)
   throw new RangeError("maxPages must be between 1 and 100");
  if(!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100)
   throw new RangeError("pageSize must be between 1 and 100");
  let after:string|undefined;
  const visited=new Set<string>();
  for(let pageNumber=0;pageNumber<maxPages;pageNumber++){
   options.signal?.throwIfAborted();
   const pageOptions:CorridorPageOptions={limit:pageSize};
   if(options.originCountry!==undefined)pageOptions.originCountry=options.originCountry;
   if(options.destinationCountry!==undefined)pageOptions.destinationCountry=options.destinationCountry;
   if(options.privacyRail!==undefined)pageOptions.privacyRail=options.privacyRail;
   if(after!==undefined)pageOptions.after=after;
   if(options.signal!==undefined)pageOptions.signal=options.signal;
   if(options.retries!==undefined)pageOptions.retries=options.retries;
   const page=await this.corridorsPage(pageOptions);
   for(const item of page.items){
    if(visited.has(item.id))throw new ApiError(502,"/v1/corridors/page");
    visited.add(item.id);
    yield item;
   }
   if(page.next_cursor===null)return;
   if(page.next_cursor===after)throw new ApiError(502,"/v1/corridors/page");
   after=page.next_cursor;
  }
  // A finite page cap is intentional; consumers can use explicit cursors
  // for larger catalogs rather than silently fetching forever.
 }
 /** Inspect one enabled, operator-configured corridor from real database state. */
 corridor(id:string,options?:RequestOptions):Promise<Corridor>{
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))
    throw new TypeError("Corridor ID must be a valid UUID");
  return this.read("/v1/corridors/"+id.toLowerCase(),corridor,options);
 }
 /** Fresh operator-batch metadata and network/schema diagnostics; never a payment authorization. */
 corridorBatchPreflight(ids:readonly string[],options?:RequestOptions):Promise<CorridorBatchPreflight>{
  const checked=assertBusinessRouteIds(ids);
  return this.read("/v1/corridors/batch/preflight?ids="+checked.join(","),
   (v):v is CorridorBatchPreflight=>validCorridorBatchPreflight(v,checked),options);
 }
 /** Fetch up to eight operator-configured public routes by ID; recipients and amounts NEVER leave the caller. */
 corridorBatch(ids:readonly string[],options?:RequestOptions):Promise<CorridorBatch>{
  const validated=assertBusinessRouteIds(ids);
  return this.read("/v1/corridors/batch?ids="+validated.join(","),
   (value):value is CorridorBatch=>validCorridorBatch(value,validated),options);
 }
 /** Live, route-specific read-only dependency preflight; not a fee quote or payment authorization. */
 corridorPreflight(id:string,options?:RequestOptions):Promise<CorridorPreflight>{
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))
   throw new TypeError("Corridor ID must be a valid UUID");
  return this.read("/v1/corridors/"+id.toLowerCase()+"/preflight",
   (value):value is CorridorPreflight=>validCorridorPreflight(value,id),options);
 }
 transaction(hash:string,options?:RequestOptions):Promise<TransactionObservation>{
  if(!/^[a-f0-9]{64}$/i.test(hash))
    throw new TypeError("Transaction hash must be exactly 64 hexadecimal characters");
  return this.read("/v1/transactions/"+hash.toLowerCase(),
   (value):value is TransactionObservation=>observation(value)&&
    value.hash.toLowerCase()===hash.toLowerCase(),options);
 }
}

/**
 * Browser-safe factory for the same-origin `/api/bridge` proxy.
 *
 * Keeps all upstream credentials and endpoints server-only.
 * Uses Stellar Testnet network configuration and read-only methods with abort support.
 * Financial execution and signing capabilities remain strictly absent.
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

export const createSameOriginBridgeClient = createBrowserBridgeClient;
export const createBridgeClient = createBrowserBridgeClient;
