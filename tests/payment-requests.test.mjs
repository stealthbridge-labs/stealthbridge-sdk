import {test} from "node:test";
import assert from "node:assert/strict";
import {validIdempotencyKey,newIdempotencyKey,prepareRequest,validPaymentReplay,
 PAYMENT_ERROR_CODES,isPaymentErrorCode} from "../dist/index.js";
const C="CAUJ5FMGDISNYEU7T6EQDYRLFF7CVC5F2PXJVEHQHY7HM275I2X6ITH6";
const G="GAAACAQDAQCQMBYIBEFAWDANBYHRAEISCMKBKFQXDAMRUGY4DUPB7JZX";
const ID="0b4f2c1e-8a7d-4f6e-9c3b-2a1d0e9f8c7b";
test("idempotency keys match the backend rule",()=>{
 for(const k of ["a".repeat(16),"A_b-0".repeat(4),"x".repeat(64)])assert.equal(validIdempotencyKey(k),true);
 for(const k of ["a".repeat(15),"x".repeat(65),"has space here!!","ключключключключ",16,null])assert.equal(validIdempotencyKey(k),false);
 const k=newIdempotencyKey();
 assert.equal(validIdempotencyKey(k),true);assert.notEqual(k,newIdempotencyKey());
});
test("prepareRequest builds the exact body and refuses bad keys",()=>{
 const base={contract_address:C,destination:G,asset:"XLM",amount_stroops:10};
 assert.deepEqual(Object.keys(prepareRequest(base)).sort(),["action","amount_stroops","asset","contract_address","destination"]);
 assert.equal(prepareRequest({...base,idempotency_key:"k".repeat(20)}).idempotency_key,"k".repeat(20));
 assert.throws(()=>prepareRequest({...base,idempotency_key:"short"}),TypeError);
 assert.throws(()=>prepareRequest({...base,amount_stroops:0}),TypeError);
 assert.throws(()=>prepareRequest({...base,amount_stroops:1.5}),TypeError);
});
const later={replayed:true,id:ID,status:"submitted",contract_address:C,destination:G,asset:"XLM",
 asset_contract:C,amount_stroops:10,fee_estimate_stroops:100,tx_hash:"a".repeat(64),ledger:null,error_code:null};
test("replays of sent payments carry evidence and no signing material",()=>{
 assert.equal(validPaymentReplay(later),true);
 assert.equal(validPaymentReplay({...later,status:"confirmed",ledger:123}),true);
 assert.equal(validPaymentReplay({...later,status:"confirmed"}),false,"confirmed needs a ledger");
 assert.equal(validPaymentReplay({...later,status:"confirmed",tx_hash:null,ledger:5}),false);
 assert.equal(validPaymentReplay({...later,challenge:"x".repeat(43)}),false,"no challenge after prepare");
 assert.equal(validPaymentReplay({...later,replayed:false}),false);
 assert.equal(validPaymentReplay({...later,status:"settled"}),false);
});
test("a prepared replay must be a complete, signable prepared payment",()=>{
 const prepared={replayed:true,id:ID,status:"prepared",contract_address:C,destination:G,asset:"XLM",
  asset_contract:C,amount_stroops:10,fee_estimate_stroops:100,tx_hash:null,ledger:null,error_code:null,
  network_passphrase:"Test SDF Network ; September 2015",expiration_ledger:900,fee_payer:"stealthbridge-relayer",
  authorization_preimage_xdr:"AAAA",challenge:"A".repeat(43),credential_id:"cred_1",rp_id:"stealthbridge.vercel.app"};
 assert.equal(validPaymentReplay(prepared),true);
 const {challenge:_c,...missing}=prepared;
 assert.equal(validPaymentReplay(missing),false);
 assert.equal(validPaymentReplay({...prepared,tx_hash:"a".repeat(64)}),false);
});
test("error codes are the backend's stable list",()=>{
 assert.equal(new Set(PAYMENT_ERROR_CODES).size,PAYMENT_ERROR_CODES.length);
 assert.equal(isPaymentErrorCode("IDEMPOTENCY_CONFLICT"),true);
 assert.equal(isPaymentErrorCode("SETTLED"),false);
});
