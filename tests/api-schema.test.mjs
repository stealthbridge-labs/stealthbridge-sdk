import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const generator=path.join(root,"scripts/generate-api-types.mjs");
function run(...args){
 const child=spawnSync(process.execPath,[generator,...args],{cwd:root,encoding:"utf8"});
 assert.equal(child.status,0,child.stdout+"\n"+child.stderr);
 return child.stdout;
}
test("regeneration is byte-for-byte deterministic and source-pinned",async()=>{
 const actual=await readFile(path.join(root,"src/generated/api-wire.ts"),"utf8");
 assert.equal(run("--stdout"),actual);
 assert.equal(run("--stdout"),actual);
 assert.match(run("--check"),/PASS: generated SDK types/);
 assert.match(actual,/Mirror of stealthbridge-backend api\/openapi.yaml/);
 assert.doesNotMatch(actual,/\bany\b/);
});
test("wire models keep the Testnet-only and payments-disabled literals",async()=>{
 const actual=await readFile(path.join(root,"src/generated/api-wire.ts"),"utf8");
 assert.match(actual,/network: "testnet";/);
 assert.match(actual,/payments: "disabled";/);
 assert.doesNotMatch(actual,/Corridor|Capabilities|ContractDiscovery|SmartAccountKit/);
});
test("generated SDK types are consumed by the public client interfaces",async()=>{
 const types=await readFile(path.join(root,"src/types.ts"),"utf8");
 for(const name of ["NetworkStatus","Readiness","TransactionObservation"])
  assert.match(types,new RegExp("extends Api"+name+"\\b"));
 const yaml=await readFile(path.join(root,"specs/backend-openapi.v0.3.yaml"),"utf8");
 assert.equal((yaml.match(/^components:$/gm)||[]).length,1);
});
test("the API spec holds only read-only public routes; no payment or settlement write exists",async()=>{
 const yaml=await readFile(path.join(root,"specs/backend-openapi.v0.3.yaml"),"utf8");
 const paths=[...yaml.matchAll(/^  (\/[^:]*):$/gm)].map(m=>m[1]).sort();
 assert.deepEqual(paths,["/health","/internal/metrics","/ready","/v1/network","/v1/transactions/{hash}",
  "/v1/wallet/classic-recipient/{address}","/v1/wallet/recipient/{address}"]);
 assert.doesNotMatch(yaml,/^    (post|put|patch|delete):$/m);
});

test("pinned customer recipient projection is GET-only and never exposes code hashes",async()=>{
 const yaml=await readFile(path.join(root,"specs/backend-openapi.v0.3.yaml"),"utf8");
 const route=yaml.split("  /v1/wallet/recipient/{address}:\n")[1]?.split("\n  /v1/")[0]??"";
 assert.match(route,/^    get:$/m);
 assert.doesNotMatch(route,/^    post:$/m);
 assert.match(route,/RecipientPresence/);
 const schema=yaml.split("    RecipientPresence:\n")[1]?.split("\n    TransactionObservation:")[0]??"";
 assert.match(schema,/contract_instance_found/);
 assert.doesNotMatch(schema,/executable_wasm_hash/);
});

test("classic Testnet account existence projection is GET-only with no payout or private data",async()=>{
 const yaml=await readFile(path.join(root,"specs/backend-openapi.v0.3.yaml"),"utf8");
 const route=yaml.split("  /v1/wallet/classic-recipient/{address}:\n")[1]?.split("\n  /v1/")[0]??"";
 assert.match(route,/^    get:$/m);
 assert.doesNotMatch(route,/^    post:$/m);
 assert.match(route,/ClassicRecipientPresence/);
 const schema=yaml.split("    ClassicRecipientPresence:\n")[1]?.split("\n    RecipientPresence:")[0]??"";
 assert.match(schema,/classic_account_found/);
 assert.doesNotMatch(schema,/balances|signers|trustlines/);
});
