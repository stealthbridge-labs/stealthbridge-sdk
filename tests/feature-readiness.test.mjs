import {test} from "node:test";
import assert from "node:assert/strict";
import {validFeatureReadiness,StealthBridgeClient} from "../dist/index.js";
const now=1800000000;
const ok={schema_version:2,network:"testnet",observed_at_unix:now,features:{
 account_beneficiaries:"disabled",relay:"configured",private_payments:"testnet"}};
const f=(x)=>({...ok,features:{...ok.features,...x}});
test("every backend state is accepted",()=>{
 for(const s of ["active","disabled","schema-missing","database-unavailable"])
  assert.equal(validFeatureReadiness(f({account_beneficiaries:s}),now),true);
 assert.equal(validFeatureReadiness(f({relay:"not-configured"}),now),true);
 assert.equal(validFeatureReadiness(f({private_payments:"unavailable"}),now),true);
});
test("mainnet, real-value, stale, old and extended bodies are rejected",()=>{
 for(const bad of [
  f({private_payments:"mainnet"}),f({private_payments:"available"}),f({private_payments:"active"}),
  f({account_beneficiaries:"enabled"}),f({relay:"yes"}),
  {...ok,network:"mainnet"},{...ok,schema_version:1},
  {...ok,observed_at_unix:now-121},{...ok,observed_at_unix:now+31},{...ok,extra:1},
  {...ok,features:null},null,[],"ok"
 ])assert.equal(validFeatureReadiness(bad,now),false,JSON.stringify(bad));
});
test("unknown feature keys are ignored; a missing known feature is not",()=>{
 assert.equal(validFeatureReadiness(f({business_approvals:"active",webhooks:"disabled"}),now),true);
 const {relay,...missing}=ok.features;
 assert.equal(validFeatureReadiness({...ok,features:{...missing,webhooks:"active"}},now),false);
 assert.equal(validFeatureReadiness(f({business_approvals:"active",private_payments:"mainnet"}),now),false);
});
test("client reads the feature diagnostic path",async()=>{
 let requested="";
 const client=new StealthBridgeClient({apiBaseUrl:"/api/bridge",network:"testnet",
  fetchImpl:async url=>{requested=String(url);return new Response(JSON.stringify({...ok,observed_at_unix:Math.floor(Date.now()/1000)}),
   {status:200,headers:{"content-type":"application/json"}});}});
 assert.equal((await client.featureReadiness()).features.private_payments,"testnet");
 assert.equal(requested,"/api/bridge/v1/diagnostics/features");
});
