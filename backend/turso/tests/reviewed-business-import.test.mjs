import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
import {createSnapshot,encryptSnapshot} from "../snapshot.mjs";
import {verifyReviewedDestination} from "../verify-reviewed-destination.mjs";
import {verifySourcePublicViews} from "../public-view-contract.mjs";
import {canonicalFreezeInstant,assertFreezePrecedesSnapshot} from "../freeze-provenance.mjs";
import {runReviewedImport,requestedImportAction,importApprovalPhrase} from "../import-reviewed-live.mjs";
import {EXPECTED_TABLES} from "../production-inventory.mjs";
import {initializeReviewedSchema,loadReviewedBusiness,prepareReviewedBusiness,REVIEWED_TABLES} from "../reviewed-business-import.mjs";
const inv=JSON.parse(await readFile(new URL("../business-inventory.json",import.meta.url),"utf8"));
const expectedDefaults=JSON.parse(await readFile(new URL("../business-defaults.json",import.meta.url),"utf8")).expressions;
const sourceViews=JSON.parse(await readFile(new URL("../public-view-source-baseline.json",import.meta.url),"utf8")).views;
const FROZEN_AT="2026-12-01T00:00:00.000000Z";
const data={
 "fbmn_admin.channels":[{code:"public_web",label:"Website"}],
 "fbmn_admin.audit_events":[{id:"9007199254740993",auth_subject:"synthetic",action:"session.read",outcome:"allowed",created_at:"2026-12-01 01:00:00.123456+00"}],
 "fbmn_catalog.categories":[
  {id:"22222222-2222-4222-8222-222222222222",parent_id:"11111111-1111-4111-8111-111111111111",category_label:"Vở",created_at:"2026-12-01 01:00:00+00",category_code:"V02"},
  {id:"11111111-1111-4111-8111-111111111111",parent_id:null,category_label:"Tập",created_at:"2026-12-01 01:00:00+00",category_code:"V01"}
 ],
 "fbmn_catalog.skus":[{sku_cong_ty:"0001",family_id:null,ten_goc_xnt:null,ten_goc_bang_gia:null,ten_san_pham:"Synthetic",barcode:"00123",paper_size:null,product_spec:"{\"exact\":9007199254740993}",evidence:"{}",price_verification:"unverified",review_status:"draft",reviewed_by:null,reviewed_at:null,revision:1,created_at:"2026-12-01 01:00:00+00",updated_at:"2026-12-01 01:00:00+00",category_id:"22222222-2222-4222-8222-222222222222"}],
 "fbmn_catalog_private.web_home_layout":[{singleton:true,category_ids:["p5-uncategorized"],featured_skus:["0001"],category_limit:6,product_limit:4,section_order:["categories","products"],revision:1,updated_by:"synthetic",updated_at:"2026-12-01 01:00:00+00"}]
};
const metadata={
 source:"neon-postgresql",project_id:inv.source.project_id,branch_id:inv.source.branch_id,endpoint_id:"synthetic",database:"neondb",
 objects:Object.entries(sourceViews).map(([name,row])=>({
   schema_name:"fbmn_public",kind:"view",name,definition:row.definition})),
 constraints:inv.tables.flatMap(t=>t.constraints.map(c=>({schema_name:t.schema,table_name:t.name,...c}))),
 indexes:inv.tables.flatMap(t=>t.indexes.map(i=>({schema_name:t.schema,table_name:t.name,name:i.name,definition:i.definition}))),
 catalogue_index_keys:{skus:[{sku_cong_ty:"0001",fold_key:"0001"}],categories:[{id:"11111111-1111-4111-8111-111111111111",fold_key:"tập"},{id:"22222222-2222-4222-8222-222222222222",fold_key:"vở"}]},
 identity_sequences:inv.tables.flatMap(t=>t.columns.filter(c=>c.identity).map(c=>({schema_name:t.schema,table_name:t.name,column_name:c.name,increment:"1",cycle:false,last_value:t.schema==="fbmn_admin"&&t.name==="audit_events"?"9007199254740999":"1",is_called:t.schema==="fbmn_admin"&&t.name==="audit_events"})))
};
function fixture(overrides={}){
 const tables=inv.tables.map(t=>{
   const columns=t.columns.map(c=>({name:c.name,pg_type:c.pg_type,required:c.not_null,identity:c.identity,generated:c.generated,
     default_sql:expectedDefaults[t.schema+"."+t.name+"."+c.name]??null}));
   const rows=(data[t.schema+"."+t.name]??[]).map(row=>columns.map(c=>{
     assert.ok(Object.hasOwn(row,c.name));
     const value=row[c.name];
     return value===null?["null"]:[c.pg_type==="jsonb"?"pg_json":"json",value];
   }));
   return {schema:t.schema,name:t.name,columns,rows};
 });
 for(const [schema,name] of EXPECTED_TABLES.filter(x=>x[0]==="neon_auth"))
   tables.push({schema,name,columns:[{name:"synthetic",pg_type:"text"}],rows:[[["json","never copy"]]]});
 return createSnapshot({...structuredClone(metadata),...overrides},tables);
}
async function dbFixture(t){
 const db=createClient({url:"file::memory:",intMode:"bigint"});
 t.after(()=>db.close());
 await initializeReviewedSchema(db);
 return db;
}
test("reviewed final tables rehearse with FK, exact SKU/JSON, source case keys and sequence high water",async t=>{
 const db=await dbFixture(t);
 const summary=await loadReviewedBusiness(db,fixture());
 assert.equal(summary.tables,84);assert.equal(summary.remaining_business_tables,0);assert.equal(summary.auth_tables_copied,0);
 const sku=(await db.execute("SELECT sku_cong_ty,barcode,product_spec,sku_fold_key FROM fbmn_catalog__skus")).rows[0];
 assert.equal(sku.sku_cong_ty,"0001");assert.equal(sku.barcode,"00123");assert.equal(sku.product_spec,'{"exact":9007199254740993}');assert.equal(sku.sku_fold_key,"0001");
 assert.equal((await db.execute("SELECT created_at FROM fbmn_admin__audit_events")).rows[0].created_at,"2026-12-01T01:00:00.123456Z");
 const result=await db.execute("INSERT INTO fbmn_admin__audit_events(auth_subject,action,outcome) VALUES('synthetic','session.read','allowed') RETURNING id");
 assert.equal(result.rows[0].id,9007199254741000n);
 assert.equal((await db.execute("SELECT name FROM sqlite_master WHERE name LIKE '%neon_auth%'")).rows.length,0);
 await assert.rejects(loadReviewedBusiness(db,fixture()),/reviewed_target_not_empty/);
});
test("source drift, missing fold keys, or missing sequence state fail before writes",async t=>{
 const db=await dbFixture(t);
 await assert.rejects(loadReviewedBusiness(db,fixture({catalogue_index_keys:undefined})),/catalogue_index_keys_missing/);
 await assert.rejects(loadReviewedBusiness(db,fixture({identity_sequences:[]})),/source_sequence_not_supported/);
 const s=fixture();s.tables[0].columns[0].pg_type="integer";
 assert.throws(()=>prepareReviewedBusiness(s),/source_schema_drift/);
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_admin__channels")).rows[0].n,0n);
});
test("FK failure or late checksum failure rolls back all reviewed data",async t=>{
 const db=await dbFixture(t);
 await db.execute("CREATE TRIGGER corrupt_barcode AFTER INSERT ON fbmn_catalog__skus BEGIN UPDATE fbmn_catalog__skus SET barcode='changed' WHERE sku_cong_ty=NEW.sku_cong_ty; END");
 await assert.rejects(loadReviewedBusiness(db,fixture()),/reviewed_destination_checksum_mismatch/);
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_admin__audit_events")).rows[0].n,0n);
});

test("rehearsal accepts newly verified rotated production branch, rejects unverified rotation",()=>{
 const rotated={branch_id:"br-rotated-production",endpoint_id:"ep-rotated-production"};
 assert.throws(()=>prepareReviewedBusiness(fixture(rotated)),/reviewed_source_identity_mismatch/);
 assert.throws(()=>prepareReviewedBusiness(fixture({...rotated,production_branch_name:"preview",production_branch_verified:true})),/reviewed_source_identity_mismatch/);
 assert.equal(prepareReviewedBusiness(fixture({...rotated,production_branch_name:"production",production_branch_verified:true})).length,84);
});

test("source defaults, generated columns, CHECK/FK, and indexes must match reviewed PostgreSQL",()=>{
 const cases=[
  s=>{s.tables.find(t=>t.schema==="fbmn_admin"&&t.name==="audit_events").columns[4].default_sql="now() + interval '1 day'";},
  s=>{s.tables.find(t=>t.schema==="fbmn_admin"&&t.name==="audit_events").columns[0].generated="s";},
  s=>{s.metadata.constraints.find(c=>c.schema_name==="fbmn_catalog"&&c.table_name==="skus").definition+=" -- drift";},
  s=>{s.metadata.indexes.find(c=>c.schema_name==="fbmn_catalog"&&c.table_name==="skus").definition+=" -- drift";},
  s=>{s.metadata.constraints=s.metadata.constraints.filter(c=>!(c.schema_name==="fbmn_catalog"&&c.table_name==="skus"));},
  s=>{s.metadata.indexes=s.metadata.indexes.filter(c=>!(c.schema_name==="fbmn_catalog"&&c.table_name==="skus"));}
 ];
 for(const change of cases){const s=fixture();change(s);assert.throws(()=>prepareReviewedBusiness(s),/source_schema_drift/);}
});

test("live PostgreSQL NOT NULL constraints are already compared through required columns",()=>{
 const s=fixture();
 s.metadata.constraints.push({schema_name:"fbmn_catalog",table_name:"skus",name:"skus_sku_cong_ty_not_null",kind:"n",definition:"NOT NULL sku_cong_ty"});
 assert.equal(prepareReviewedBusiness(s).length,84);
 s.metadata.constraints.push({schema_name:"fbmn_catalog",table_name:"skus",name:"unknown_extra_check",kind:"c",definition:"CHECK (0=1)"});
 assert.throws(()=>prepareReviewedBusiness(s),/source_schema_drift/);
});

test("reviewed importer rejects any unrecognized extra table despite allowing FTS5 shadows",async t=>{
 const db=await dbFixture(t);
 await db.execute("CREATE TABLE suspicious_shadow (id TEXT) STRICT");
 await assert.rejects(loadReviewedBusiness(db,fixture()),/reviewed_target_schema_mismatch/);
});

test("encrypted real-target runner defaults to read-only precheck and requires restored backup + frozen writes",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 const passphrase="synthetic-passphrase-24-characters";
 const snapshot=fixture({source_freeze_at:FROZEN_AT,source_freeze_attestation:"writes_frozen_before_export",
  source_transaction_started_at:"2026-12-01T00:00:00.000001Z",exported_at:"2026-12-01T00:00:01.000Z"});
 const archive=encryptSnapshot(snapshot,passphrase);
 const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",
  TURSO_AUTH_TOKEN:"synthetic",FBMN_EXPORT_PATH:"synthetic.enc.json",
  FBMN_EXPORT_PASSPHRASE:passphrase,FBMN_SOURCE_FROZEN_AT:FROZEN_AT};
 const options=[];
 const client=config=>{
  options.push(config);
  return {execute:stmt=>db.execute(stmt),executeMultiple:query=>db.executeMultiple(query),
   transaction:mode=>db.transaction(mode),close(){}};
 };
 const run=changes=>runReviewedImport({...env,...changes},{loadArchive:async()=>archive,createDb:client});
 assert.equal(requestedImportAction(env),"precheck");
 const precheck=await run({});
 assert.equal(precheck.target_empty,true);
 assert.equal(precheck.business_tables,84);
 assert.equal(precheck.auth_tables_to_copy,0);
 assert.equal((await db.execute("SELECT count(*) AS n FROM sqlite_master WHERE type='table'")).rows[0].n,0n);
 const attempted={FBMN_REVIEWED_IMPORT_ACTION:"apply",FBMN_REVIEWED_IMPORT_APPROVAL:importApprovalPhrase};
 await assert.rejects(run(attempted),/reviewed_import_requires_backup_freeze_and_approval/);
 await assert.rejects(run({...attempted,FBMN_SOURCE_WRITES_FROZEN:"true"}),/reviewed_import_requires_backup_freeze_and_approval/);
 const applied=await run({...attempted,FBMN_SOURCE_WRITES_FROZEN:"true",
  FBMN_EXTERNAL_ENCRYPTED_BACKUP_RESTORED:"true"});
 assert.equal(applied.action,"apply");assert.equal(applied.business_tables,84);
 assert.equal(applied.business_rows,6);assert.equal(applied.auth_tables_copied,0);
 assert.equal(applied.production_cutover,false);
 assert.ok(options.every(x=>x.intMode==="bigint"));
 const verified=await run({FBMN_REVIEWED_IMPORT_ACTION:"verify"});
 assert.equal(verified.action,"verify");assert.equal(verified.business_rows,6);
 assert.equal((await db.execute("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE '%neon_auth%'")).rows[0].n,0n);
 await assert.rejects(run({...attempted,FBMN_SOURCE_WRITES_FROZEN:"true",
  FBMN_EXTERNAL_ENCRYPTED_BACKUP_RESTORED:"true"}),/reviewed_import_requires_empty_target/);
 await db.execute("UPDATE fbmn_catalog__skus SET barcode='unauthorized-drift' WHERE sku_cong_ty='0001'");
 await assert.rejects(verifyReviewedDestination(db,snapshot),/reviewed_destination_checksum_mismatch/);
});

test("final import rejects stale archives even if flags were set after taking them",async()=>{
 const frozen={source_freeze_at:FROZEN_AT,source_freeze_attestation:"writes_frozen_before_export",
  exported_at:"2026-12-01T00:00:01.000Z"};
 assert.throws(()=>assertFreezePrecedesSnapshot(frozen,FROZEN_AT),/reviewed_freeze_timestamp_invalid/);
 const early={...frozen,source_transaction_started_at:"2026-11-30T23:59:59.999999Z"};
 assert.throws(()=>assertFreezePrecedesSnapshot(early,FROZEN_AT),/reviewed_snapshot_predates_source_freeze/);
 const mismatched={...frozen,source_transaction_started_at:"2026-12-01T00:00:00.000001Z"};
 assert.throws(()=>assertFreezePrecedesSnapshot(mismatched,"2026-11-30T22:00:00.000000Z"),/reviewed_snapshot_not_frozen_at_export/);
 assert.equal(assertFreezePrecedesSnapshot(mismatched,FROZEN_AT).source_frozen_at,FROZEN_AT);
 // Operator clock can lag behind PostgreSQL without invalidating the
 // source-side proof: freeze time <= PostgreSQL transaction start.
 const laggingHost={...mismatched,exported_at:"2026-11-30T23:58:00.000Z"};
 assert.equal(assertFreezePrecedesSnapshot(laggingHost,FROZEN_AT).source_transaction_started_at,
  mismatched.source_transaction_started_at);
 const noHostClock={...mismatched,exported_at:undefined};
 assert.equal(assertFreezePrecedesSnapshot(noHostClock,FROZEN_AT).source_frozen_at,FROZEN_AT);
 assert.equal(canonicalFreezeInstant("2026-12-01T00:00:00.123Z"),"2026-12-01T00:00:00.123000Z");
 for(const invalid of ["2026-02-30T00:00:00.000Z","2026-12-01T28:00:00.000Z",
   "2026-12-01 00:00:00Z","2026-12-01T00:00:00Z"]){
  assert.throws(()=>canonicalFreezeInstant(invalid),/reviewed_freeze_timestamp_invalid/);
 }
});
test("the frozen-import action rejects a real-looking but stale encrypted archive before connecting",async()=>{
 const pass="synthetic-passphrase-24-characters",old=fixture({exported_at:"2026-12-01T00:00:01.000Z"});
 const env={FBMN_REVIEWED_IMPORT_ACTION:"apply",FBMN_REVIEWED_IMPORT_APPROVAL:importApprovalPhrase,
  FBMN_SOURCE_WRITES_FROZEN:"true",FBMN_EXTERNAL_ENCRYPTED_BACKUP_RESTORED:"true",
  FBMN_SOURCE_FROZEN_AT:FROZEN_AT,FBMN_EXPORT_PATH:"synthetic.enc.json",
  FBMN_EXPORT_PASSPHRASE:pass,TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
 let touched=false;
 await assert.rejects(runReviewedImport(env,{loadArchive:async()=>encryptSnapshot(old,pass),
  createDb:()=>{touched=true;throw Error("must not connect");}}),/reviewed_snapshot_not_frozen_at_export/);
 assert.equal(touched,false);
});
test("23 source definitions and target SQLite view SQL are exact, not only their counts",async t=>{
 const snapshot=fixture();
 assert.deepEqual(verifySourcePublicViews(snapshot),{views:23});
 const drift=fixture();drift.metadata.objects[0].definition+=" WHERE TRUE";
 assert.throws(()=>verifySourcePublicViews(drift),/reviewed_source_views_mismatch/);
 const missing=fixture();missing.metadata.objects.pop();
 assert.throws(()=>verifySourcePublicViews(missing),/reviewed_source_views_mismatch/);
 const db=await dbFixture(t);
 await loadReviewedBusiness(db,snapshot);
 assert.equal((await verifyReviewedDestination(db,snapshot)).public_views,23);
 const original=(await db.execute("SELECT sql FROM sqlite_master WHERE name='fbmn_public__v_company'")).rows[0].sql;
 await db.execute("DROP VIEW fbmn_public__v_company");
 await db.execute("CREATE VIEW fbmn_public__v_company AS SELECT legal_name,address,phone,email,hours FROM fbmn_public__company");
 await assert.rejects(verifyReviewedDestination(db,snapshot),/reviewed_destination_view_definition_mismatch/);
 assert.match(original,/approved_at IS NOT NULL/);
});
