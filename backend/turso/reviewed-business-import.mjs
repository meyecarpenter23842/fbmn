// Rehearsal of the manually reviewed business schema only; no remote credentials.
// The complete source inventory is required; Auth is never inserted or copied.
import {readFile} from "node:fs/promises";
import {assertTableInventory} from "./production-inventory.mjs";
import {landingChecksum,sqliteValue} from "./import-landing.mjs";
import {quoteIdentifier,validateSnapshot,SNAPSHOT_VERSION} from "./snapshot.mjs";

const inventory=JSON.parse(await readFile(new URL("./business-inventory.json",import.meta.url),"utf8"));
const defaults=JSON.parse(await readFile(new URL("./business-defaults.json",import.meta.url),"utf8"));
if(defaults.source?.project_id!==inventory.source.project_id||
   defaults.source?.inventory_branch_id!==inventory.source.branch_id)
 throw Error("reviewed_default_baseline_mismatch");
const reviewed=Object.freeze([
 ...["channels","principals","user01_permissions","principal_channels","principal_permissions","config_revisions","audit_events","user01_audit"].map(n=>"fbmn_admin."+n),
 ...["categories","families","import_batches","media_assets","skus","publications","sku_media","media_cleanup_jobs","audit_events"].map(n=>"fbmn_catalog."+n),
 ...["web_app_download_settings","web_app_download_settings_audit","web_home_layout","web_home_layout_audit","web_category_display","web_category_display_audit","web_seo_settings","web_seo_settings_audit"].map(n=>"fbmn_catalog_private."+n),
 ...["articles","categories","company","dealer_information","media","products","promotions","variants"].map(n=>"fbmn_public."+n),
 ...["categories","customer_contacts","customer_price_lists","customers","price_lists","product_assets","products","sku_barcodes","sku_prices","skus","source_documents","staging_access_requests","user_access"].map(n=>"futurebook."+n),
 ...["managed_price_audit","managed_price_list_prices","managed_price_lists","price_evidence","pricebook_audit","pricebook_entries","pricebook_import_batches"].map(n=>"fbmn_catalog_private."+n),
 ...["contact_request_audit","contact_requests","outsourcing_request_audit","outsourcing_requests","website_chatbot_config","website_chatbot_config_audit"].map(n=>"fbmn_catalog_private."+n),
 ...["cms_banner_settings","cms_banner_slide_media","cms_entries","cms_entry_audit","cms_entry_media","website_catalogue_assets","website_catalogue_audit","website_catalogue_books","website_catalogue_pdfs","website_catalogue_viewer_settings","website_catalogue_viewer_settings_audit"].map(n=>"fbmn_catalog_private."+n),
 ...["ceo_ads_approvals","ceo_ads_audit","ceo_ads_connections","ceo_ads_drafts","ceo_gsc_oauth_grants","ceo_inbox_reads","ceo_mail_catalog","ceo_mail_scan","ceo_push_delivery_receipts","ceo_push_events","ceo_push_subscriptions","ceo_request_reads","chat_conversations","chat_turns"].map(n=>"fbmn_catalog_private."+n)
]);
export const REVIEWED_TABLES=reviewed;
const ddlFiles=Object.freeze(["001-app-download.sql","002-admin-rbac.sql","003-catalogue.sql","004-web-settings.sql","005-public-content.sql","006-futurebook.sql","007-private-pricing.sql","008-contact-chatbot.sql","009-cms-catalogue.sql","010-ceo-chat.sql","011-public-views.sql"]);
const targetName=id=>id.replace(".","__");
const contract=new Map(inventory.tables.map(t=>[t.schema+"."+t.name,t]));
const stmt=(sql,args=[])=>({sql,args});
const query=async(db,sql,args=[])=> (await db.execute(stmt(sql,args))).rows;
const i64max=9223372036854775807n;
const fail=code=>{throw Error(code);};
function validateSource(snapshot) {
 validateSnapshot(snapshot);
 const source=snapshot.metadata;
 // An old reviewed branch ID remains valid. A legitimate rotated production
 // branch requires explicit live Neon control-plane attestation at export.
 const rotatedProduction=source?.production_branch_verified===true&&
   source.production_branch_name==="production"&&
   /^br-[a-z0-9-]+$/.test(source.branch_id??"")&&
   /^ep-[a-z0-9-]+$/.test(source.endpoint_id??"");
 if(snapshot.version!==SNAPSHOT_VERSION||source?.source!=="neon-postgresql"||
    source?.project_id!==inventory.source.project_id||
    (source?.branch_id!==inventory.source.branch_id&&!rotatedProduction)||
    source?.database!=="neondb"||
    typeof source?.endpoint_id!=="string"||!source.endpoint_id)
   fail("reviewed_source_identity_mismatch");
 assertTableInventory(snapshot.tables);
}
function indexedKeys(snapshot,id,table){
 const field=id==="fbmn_catalog.skus"?"sku_cong_ty":id==="fbmn_catalog.categories"?"id":null;
 if(!field)return null;
 const list=snapshot.metadata.catalogue_index_keys?.[table.name];
 if(!Array.isArray(list)||list.length!==table.row_count)fail("catalogue_index_keys_missing");
 const keys=new Map();
 for(const entry of list){
   if(typeof entry?.[field]!=="string"||!entry[field]||typeof entry.fold_key!=="string"||!entry.fold_key||keys.has(entry[field]))
     fail("catalogue_index_keys_invalid");
   keys.set(entry[field],entry.fold_key);
 }
 return {field,keys,extra:{name:field==="id"?"category_label_fold_key":"sku_fold_key",pg_type:"text"}};
}
function sequenceMap(snapshot){
 const seqs=snapshot.metadata.identity_sequences;
 if(!Array.isArray(seqs))fail("source_sequence_state_missing");
 const m=new Map();
 for(const s of seqs){
   const key=s.schema_name+"."+s.table_name+"."+s.column_name;
   if(m.has(key))fail("duplicate_source_sequence");
   m.set(key,s);
 }
 return m;
}
function highWater(s,rows,index){
 if(!s||s.increment!=="1"||s.cycle!==false||typeof s.is_called!=="boolean"||typeof s.last_value!=="string"||!/^\d+$/.test(s.last_value))
   fail("source_sequence_not_supported");
 const n=BigInt(s.last_value);
 if(n<1n||n>i64max)fail("source_sequence_out_of_range");
 let max=s.is_called?n:n-1n;
 for(const row of rows){
   if(typeof row[index]!=="bigint")fail("invalid_identity_value");
   if(row[index]>max)max=row[index];
 }
 return max;
}
function assertSourceContracts(snapshot,id,expected){
 const meta=snapshot.metadata;
 if(!Array.isArray(meta?.constraints)||!Array.isArray(meta?.indexes))fail("source_schema_drift");
 const canonical=(items,fields)=>JSON.stringify(items.map(v=>fields.map(k=>v?.[k])).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
 // PostgreSQL contype='n' encodes NOT NULL; compare it via columns.required.
 const sourceConstraints=meta.constraints.filter(v=>v.schema_name===expected.schema&&v.table_name===expected.name&&v.kind!=="n");
 const sourceIndexes=meta.indexes.filter(v=>v.schema_name===expected.schema&&v.table_name===expected.name);
 if(canonical(sourceConstraints,["name","kind","definition"])!==canonical(expected.constraints,["name","kind","definition"])||
    canonical(sourceIndexes,["name","definition"])!==canonical(expected.indexes,["name","definition"]))
   fail("source_schema_drift");
 for(const e of expected.columns){
   const key=id+"."+e.name;
   const captured=Object.prototype.hasOwnProperty.call(defaults.expressions,key)?defaults.expressions[key]:null;
   if((captured!==null)!==e.has_default)fail("source_default_baseline_drift");
 }
}
export function prepareReviewedBusiness(snapshot){
 validateSource(snapshot);
 const tables=new Map(snapshot.tables.map(t=>[t.schema+"."+t.name,t]));
 const seqs=sequenceMap(snapshot);
 return reviewed.map(id=>{
   const table=tables.get(id),expected=contract.get(id);
   if(!table||!expected||table.columns.length!==expected.columns.length)fail("source_schema_drift");
   assertSourceContracts(snapshot,id,expected);
   for(let i=0;i<table.columns.length;i++){
     const actual=table.columns[i],e=expected.columns[i];
     const key=id+"."+e.name;
     const captured=Object.prototype.hasOwnProperty.call(defaults.expressions,key)?defaults.expressions[key]:null;
     if(actual.name!==e.name||actual.pg_type!==e.pg_type||actual.required!==e.not_null||
        actual.identity!==e.identity||actual.generated!==e.generated||
        actual.default_sql!==captured||(captured!==null)!==e.has_default)
       fail("source_schema_drift");
   }
   const keys=indexedKeys(snapshot,id,table),columns=table.columns.map(c=>({name:c.name,pg_type:c.pg_type}));
   const values=table.rows.map(row=>{
     const converted=row.map((cell,i)=>sqliteValue(cell,columns[i].pg_type));
     if(keys){
       const index=columns.findIndex(c=>c.name===keys.field),key=converted[index];
       if(!keys.keys.has(key))fail("catalogue_index_key_missing_for_row");
       converted.push(keys.keys.get(key));
       keys.keys.delete(key);
     }
     return converted;
   });
   if(keys){
     if(keys.keys.size)fail("catalogue_index_key_unmatched");
     columns.push(keys.extra);
   }
   const identities=expected.columns.map((c,i)=>({c,i})).filter(({c})=>c.identity);
   if(identities.length>1)fail("unsupported_identity_shape");
   const sequence=identities.length?highWater(seqs.get(id+"."+identities[0].c.name),values,identities[0].i):null;
   return {source:id,name:targetName(id),columns,values,sequence,checksum:landingChecksum(columns,values)};
 });
}
export async function initializeReviewedSchema(db){
 const existing=await query(db,"SELECT name FROM sqlite_master WHERE substr(name,1,7)<>'sqlite_' LIMIT 1");
 if(existing.length)fail("rehearsal_target_not_empty");
 for(const filename of ddlFiles)await db.executeMultiple(await readFile(new URL("./migrations/"+filename,import.meta.url),"utf8"));
}
export async function loadReviewedBusiness(db,snapshot){
 const plan=prepareReviewedBusiness(snapshot);
 const tx=await db.transaction("write");
 try{
   const names=(await query(tx,"SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,7)<>'sqlite_' ORDER BY name")).map(r=>r.name);
   const expected=plan.map(t=>t.name).sort();
   // FTS5 creates internal shadow tables. Enumerate its exact permitted names,
   // rather than accepting arbitrary tables or weakening the target-empty gate.
   const fts="fbmn_catalog_private__chat_turns_fts";
   const permittedShadow=new Set([fts,fts+"_data",fts+"_idx",fts+"_docsize",fts+"_config",fts+"_content"]);
   const unexpected=names.filter(n=>!expected.includes(n)&&!permittedShadow.has(n));
   if(unexpected.length||expected.some(n=>!names.includes(n))||!names.includes(fts))
     fail("reviewed_target_schema_mismatch");
   const virtual=await query(tx,"SELECT sql FROM sqlite_master WHERE type='table' AND name=?",[fts]);
   if(virtual.length!==1||!/^CREATE VIRTUAL TABLE fbmn_catalog_private__chat_turns_fts USING fts5\(/i.test(virtual[0].sql??""))
     fail("reviewed_target_schema_mismatch");
   if(Number((await query(tx,"PRAGMA foreign_keys"))[0]?.foreign_keys)!==1)fail("foreign_keys_disabled");
   // Parent relationships may be out of source row order; validate all FKs
   // independently after inserts, before commit. Never disable FK enforcement.
   await tx.execute("PRAGMA defer_foreign_keys=ON");
   if(Number((await query(tx,"PRAGMA defer_foreign_keys"))[0]?.defer_foreign_keys)!==1)fail("deferred_fk_unavailable");
   for(const t of plan){
     const name=quoteIdentifier(t.name);
     const cols=t.columns.map(c=>quoteIdentifier(c.name)).join(",");
     const existing=await query(tx,"SELECT count(*) AS n FROM "+name);
     if(BigInt(existing[0].n)!==0n)fail("reviewed_target_not_empty");
     const sql="INSERT INTO "+name+" ("+cols+") VALUES ("+t.columns.map(()=>"?").join(",")+")";
     for(let i=0;i<t.values.length;i+=50)await tx.batch(t.values.slice(i,i+50).map(args=>stmt(sql,args)));
     const readback=await query(tx,"SELECT "+cols+" FROM "+name);
     if(readback.length!==t.values.length||landingChecksum(t.columns,readback.map(row=>t.columns.map((_,i)=>row[i])))!==t.checksum)
       fail("reviewed_destination_checksum_mismatch");
     if(t.sequence!==null){
       await tx.execute(stmt("DELETE FROM sqlite_sequence WHERE name=?",[t.name]));
       await tx.execute(stmt("INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)",[t.name,t.sequence]));
       const sequence=await query(tx,"SELECT seq FROM sqlite_sequence WHERE name=?",[t.name]);
       if(sequence.length!==1||BigInt(sequence[0].seq)!==t.sequence)fail("reviewed_sequence_readback_mismatch");
     }
   }
   if((await query(tx,"PRAGMA foreign_key_check")).length)fail("reviewed_fk_mismatch");
   await tx.commit();
 }catch(error){
   if(!tx.closed)await tx.rollback().catch(()=>{});
   throw error;
 }finally{tx.close();}
 return {status:"reviewed_schema_rehearsal_only",tables:plan.length,rows:plan.reduce((sum,t)=>sum+t.values.length,0),remaining_business_tables:inventory.tables.length-plan.length,auth_tables_copied:0};
}
