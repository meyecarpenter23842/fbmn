import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
import {createPricebookRepository} from "../pricebook-repository.mjs";
import {pricebookMode,tursoPricebook} from "../../admin-api/turso-pricebook.mjs";
import {handlePricebook} from "../../admin-api/pricebook-service.mjs";

const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
const sku="0001",subject="neon-auth-owner",customer="12345678-1234-4123-8123-123456789abc";
const create={sku_cong_ty:sku,price_kind:"net_internal",customer_id:null,amount_vnd:0,
 currency:"VND",vat_included:false,vat_rate_bps:800,source_document:"Bảng giá gốc",
 effective_from:"2026-12-01",effective_until:null,confirm:"LUU_GIA_NHAP"};
async function fixture(t){
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 for(const f of ["002-admin-rbac.sql","003-catalogue.sql","006-futurebook.sql","007-private-pricing.sql"])
  await db.executeMultiple(await readFile(new URL("../migrations/"+f,import.meta.url),"utf8"));
 await db.execute({sql:"INSERT INTO fbmn_catalog__skus(sku_cong_ty,sku_fold_key,ten_san_pham) VALUES(?,?,?)",args:[sku,sku,"Tập giấy"]});
 const repo=createPricebookRepository(env,options=>{
  assert.equal(options.intMode,"bigint"); // Remote libSQL must not round NET.
  return {transaction:mode=>db.transaction(mode),close(){}};
 });
 const owner={role:"owner",subject,permissions:[]};
 const viewer={role:"pricing",subject:"pricing-subject",permissions:["admin.pricing.read"]};
 const neonDb=()=>{throw Error("Neon must never be queried in Turso mode");};
 const call=(method,actor=owner,body,query="")=>handlePricebook({
  request:new Request("https://admin.test/v1/admin/pricing/entries"+query,{
   method,...(body?{headers:{"content-type":"application/json"},body:JSON.stringify(body)}:{})
  }),actor,db:neonDb,repository:async()=>repo});
 return {db,repo,call,owner,viewer};
}
test("Owner-only private NET draft creation, leading-zero SKU and exact zero VND response",async t=>{
 const {db,call,viewer}=await fixture(t);
 assert.equal((await call("POST",viewer,create)).status,403);
 const added=await call("POST",undefined,create);assert.equal(added.status,201);
 const saved=(await added.json()).data;assert.equal(saved.approval_state,"draft");assert.equal(saved.revision,1);
 const response=await call("GET",undefined,undefined,"?sku="+sku);
 assert.equal(response.status,200);
 assert.equal(response.headers.get("Cache-Control"),"private, no-store");
 const body=(await response.json()).data;
 assert.equal(body.entries.length,1);assert.equal(body.entries[0].sku_cong_ty,"0001");
 assert.equal(body.entries[0].amount_vnd,"0");
 assert.equal(body.entries[0].vat_included,false);
 assert.equal(body.currency,"VND");
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_catalog_private__pricebook_audit")).rows[0].n,1n);
 assert.equal((await db.execute("SELECT approval_state FROM fbmn_catalog_private__pricebook_entries")).rows[0].approval_state,"draft");
});
test("Dealer-contract price is visible only to Owner, NET remains private and exact 64-bit values stay strings",async t=>{
 const {db,call,viewer}=await fixture(t);
 await call("POST",undefined,create);
 const dealer=await call("POST",undefined,{...create,price_kind:"dealer_contract",customer_id:customer,effective_from:"2026-12-02"});
 assert.equal(dealer.status,201);
 let result=await call("GET",viewer,undefined,"?sku="+sku);
 assert.equal((await result.json()).data.entries.length,1);
 result=await call("GET",undefined,undefined,"?sku="+sku);
 assert.equal((await result.json()).data.entries.length,2);
 // Source exports can contain INTEGER above JS's safe range; never round it.
 await db.execute({sql:"UPDATE fbmn_catalog_private__pricebook_entries SET amount_vnd=? WHERE price_kind='net_internal'",
  args:[9007199254740993n]});
 const response=await call("GET",viewer,undefined,"?sku="+sku);
 assert.equal((await response.json()).data.entries[0].amount_vnd,"9007199254740993");
});
test("optimistic PATCH, date validity and audit rollback protect draft price provenance",async t=>{
 const {db,call}=await fixture(t);
 const initial=(await (await call("POST",undefined,create)).json()).data;
 const patch={id:initial.id,expected_revision:1,amount_vnd:22500,vat_included:true,vat_rate_bps:800,
  source_document:"Giá NET được xác minh",effective_until:"2026-12-31",confirm:"CAP_NHAT_GIA_NHAP"};
 const applied=await call("PATCH",undefined,patch);assert.equal(applied.status,200);
 assert.equal((await applied.json()).data.revision,2);
 assert.equal((await call("PATCH",undefined,patch)).status,409);
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_catalog_private__pricebook_audit")).rows[0].n,2n);
 const status=(await db.execute("SELECT amount_vnd,vat_included,approval_state,revision,effective_until FROM fbmn_catalog_private__pricebook_entries")).rows[0];
 assert.deepEqual([status.amount_vnd,status.vat_included,status.approval_state,status.revision,status.effective_until],
  [22500n,1n,"draft",2n,"2026-12-31"]);
 assert.equal((await call("PATCH",undefined,{...patch,expected_revision:2,effective_until:"2026-02-30"})).status,400);
 assert.equal((await call("PATCH",undefined,{...patch,expected_revision:2,effective_until:"2026-11-30"})).status,409);
 await db.execute("CREATE TRIGGER fail_price_audit BEFORE INSERT ON fbmn_catalog_private__pricebook_audit BEGIN SELECT RAISE(ABORT,'synthetic audit error'); END");
 assert.equal((await call("PATCH",undefined,{...patch,expected_revision:2,amount_vnd:999999})).status,503);
 assert.equal((await db.execute("SELECT amount_vnd FROM fbmn_catalog_private__pricebook_entries")).rows[0].amount_vnd,22500n);
 assert.equal((await db.execute("SELECT revision FROM fbmn_catalog_private__pricebook_entries")).rows[0].revision,2n);
});
test("private pricebook rejects duplicate SKU/date, fake currencies and dangerous scope",async t=>{
 const {call,db}=await fixture(t);
 assert.equal((await call("POST",undefined,create)).status,201);
 assert.equal((await call("POST",undefined,create)).status,409);
 for(const change of [{currency:"USD"},{amount_vnd:"0"},{amount_vnd:-1},
  {effective_from:"2023-02-29"},{price_kind:"dealer_contract",customer_id:null},
  {source_document:""},{confirm:"AUTO_PUBLISH"}]){
  const response=await call("POST",undefined,{...create,...change});
  assert.equal(response.status,400,JSON.stringify(change));
 }
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_catalog_private__pricebook_entries")).rows[0].n,1n);
});
test("Turso pricebook opt-in fails closed without target and keeps Neon as default",async()=>{
 assert.equal(pricebookMode({}),"neon");
 assert.throws(()=>pricebookMode({FBMN_PRICEBOOK_DB:"unknown"}),/pricebook_unavailable/);
 await assert.rejects(tursoPricebook({}),/pricebook_unavailable/);
 await assert.rejects(tursoPricebook({FBMN_PRICEBOOK_DB:"turso"},()=>{}),/missing_turso_configuration/);
});
