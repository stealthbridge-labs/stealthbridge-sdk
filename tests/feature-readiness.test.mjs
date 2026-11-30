import {test} from "node:test";
import assert from "node:assert/strict";
import {validFeatureReadiness,StealthBridgeClient} from "../dist/index.js";
const now=1800000000;
const ok={schema_version:1,network:"testnet",observed_at_unix:now,features:{
 payment_lifecycle:"schema-missing",account_beneficiaries:"disabled",business_payments:"disabled",
 smart_account_payments:"configured",private_payments:"unavailable"}};
const f=(x)=>({...ok,features:{...ok.features,...x}});
test("every backend state is accepted",()=>{
 for(const s of ["active","schema-missing","database-unavailable"])
  assert.equal(validFeatureReadiness(f({payment_lifecycle:s}),now),true);
 for(const s of ["active","disabled","schema-missing","database-unavailable"])
  assert.equal(validFeatureReadiness(f({account_beneficiaries:s}),now),true);
 for(const s of ["active","disabled","schema-missing","database-unavailable"])
  assert.equal(validFeatureReadiness(f({business_payments:s}),now),true);
 assert.equal(validFeatureReadiness(f({smart_account_payments:"not-configured"}),now),true);
});
test("privacy claims, mainnet, stale and extended bodies are rejected",()=>{
 for(const bad of [
  f({private_payments:"available"}),f({private_payments:"active"}),
  f({payment_lifecycle:"disabled"}),f({account_beneficiaries:"enabled"}),f({business_payments:"approved"}),
  f({extra:"authority"}),{...ok,network:"mainnet"},{...ok,schema_version:2},
  {...ok,observed_at_unix:now-121},{...ok,observed_at_unix:now+31},{...ok,extra:1},
  {...ok,features:null},null,[],"ok"
 ])assert.equal(validFeatureReadiness(bad,now),false,JSON.stringify(bad));
});
test("client reads the feature diagnostic path",async()=>{
 let requested="";
 const client=new StealthBridgeClient({apiBaseUrl:"/api/bridge",network:"testnet",
  fetchImpl:async url=>{requested=String(url);return new Response(JSON.stringify({...ok,observed_at_unix:Math.floor(Date.now()/1000)}),
   {status:200,headers:{"content-type":"application/json"}});}});
 assert.equal((await client.featureReadiness()).features.private_payments,"unavailable");
 assert.equal(requested,"/api/bridge/v1/diagnostics/features");
});
