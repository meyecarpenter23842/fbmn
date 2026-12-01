// DB05 private, draft-only pricebook. Never exported through Public Worker.
// Full 64-bit amounts are stored in INTEGER and returned as decimal strings.
// All updates/related audit records commit atomically in a write transaction.
import {tursoTargetConfig} from "./target-config.mjs";

const BOOK="fbmn_catalog_private__pricebook_entries";
const AUDIT="fbmn_catalog_private__pricebook_audit";
const sql=(text,args=[])=>({sql:text,args});
const isSubject=x=>typeof x==="string"&&x.length>=1&&x.length<=200&&!x.includes("\0");
const isSku=x=>typeof x==="string"&&x.length>=1&&x.length<=80&&x.trim()===x&&!/[\x00-\x1f\x7f]/.test(x);
const isMoney=x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000000000;
const isUuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const isDate=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&
 !Number.isNaN(Date.parse(x))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
const isSource=x=>typeof x==="string"&&x.trim()===x&&x.length>=1&&x.length<=300&&
 !/[\x00-\x1f\x7f]/.test(x);
function validate(entry,update=false){
 if(!entry||typeof entry!=="object"||Array.isArray(entry)||!isMoney(entry.amount_vnd)||
    typeof entry.vat_included!=="boolean"||
    !(entry.vat_rate_bps===null||Number.isInteger(entry.vat_rate_bps)&&
      entry.vat_rate_bps>=0&&entry.vat_rate_bps<=10000)||
    !isSource(entry.source_document))throw Error("invalid_price");
 if(update){
  if(!isUuid(entry.id)||!Number.isSafeInteger(entry.expected_revision)||entry.expected_revision<1||
    !(entry.effective_until===null||isDate(entry.effective_until)))
   throw Error("invalid_price");
 }else if(!isSku(entry.sku_cong_ty)||
    !["source","net_internal","retail_public","dealer_contract"].includes(entry.price_kind)||
    (entry.price_kind==="dealer_contract"?!isUuid(entry.customer_id):entry.customer_id!==null)||
    entry.currency!=="VND"||!isDate(entry.effective_from)||
    !(entry.effective_until===null||isDate(entry.effective_until)&&
      entry.effective_until>=entry.effective_from))throw Error("invalid_price");
}
const asBoolean=v=>{
 if(v===1n||v===1||v===true)return true;
 if(v===0n||v===0||v===false)return false;
 throw Error("pricebook_invalid_boolean");
};
const version=v=>{
 const n=Number(v);
 if(!Number.isSafeInteger(n)||n<1)throw Error("pricebook_invalid_revision");
 return n;
};
const date=v=>v===null?null:String(v);
function toEntry(row){
 return {id:String(row.id),sku_cong_ty:String(row.sku_cong_ty),
  price_kind:String(row.price_kind),customer_id:date(row.customer_id),
  amount_vnd:String(row.amount_vnd),currency:String(row.currency),
  vat_included:asBoolean(row.vat_included),
  vat_rate_bps:row.vat_rate_bps===null?null:Number(row.vat_rate_bps),
  source_document:String(row.source_document),
  effective_from:String(row.effective_from),effective_until:date(row.effective_until),
  approval_state:String(row.approval_state),revision:version(row.revision)};
}
export function createPricebookRepository(env,createClient){
 const config=tursoTargetConfig(env);
 if(typeof createClient!=="function")throw Error("pricebook_unavailable");
 async function transact(mode,fn){
  // Do not round imported bigint NET amounts above Number.MAX_SAFE_INTEGER.
  const db=createClient({...config,intMode:"bigint"});
  let tx;
  try{
   tx=await db.transaction(mode);
   const result=await fn(tx);
   await tx.commit();
   return result;
  }catch(error){
   if(tx&&!tx.closed)await tx.rollback().catch(()=>{});
   throw error;
  }finally{
   try{tx?.close();}finally{db.close();}
  }
 }
 const rows=(tx,text,args=[])=>tx.execute(sql(text,args)).then(r=>r.rows);
 return Object.freeze({
  list:(sku,isOwner)=>transact("read",async tx=>{
   if(!isSku(sku)||typeof isOwner!=="boolean")throw Error("invalid_pricebook_query");
   const result=await rows(tx,"SELECT id,sku_cong_ty,price_kind,customer_id,amount_vnd,"+
    "currency,vat_included,vat_rate_bps,source_document,effective_from,effective_until,"+
    "approval_state,revision FROM "+BOOK+" WHERE sku_cong_ty=? "+
    "AND (price_kind<>'dealer_contract' OR ?=1) "+
    "ORDER BY price_kind,customer_id,effective_from DESC LIMIT 101",[sku,isOwner?1:0]);
   if(result.length>100)throw Error("too_many_price_versions");
   return {entries:result.map(toEntry),currency:"VND",empty:result.length===0};
  }),
  create:(entry,subject)=>transact("write",async tx=>{
   if(!isSubject(subject))throw Error("invalid_price_actor");
   validate(entry);
   const inserted=await rows(tx,"INSERT INTO "+BOOK+
    "(sku_cong_ty,price_kind,customer_id,amount_vnd,currency,vat_included,vat_rate_bps,"+
    "source_document,effective_from,effective_until,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?) "+
    "RETURNING id,revision,approval_state",
    [entry.sku_cong_ty,entry.price_kind,entry.customer_id,BigInt(entry.amount_vnd),
     "VND",entry.vat_included?1:0,entry.vat_rate_bps,entry.source_document,
     entry.effective_from,entry.effective_until,subject]);
   if(inserted.length!==1)throw Error("pricebook_unavailable");
   const saved=inserted[0];
   await tx.execute(sql("INSERT INTO "+AUDIT+
    "(entry_id,actor_subject,action,old_revision,new_revision,old_amount_vnd,"+
    "new_amount_vnd,old_vat_included,new_vat_included,source_document) "+
    "VALUES(?,?,'create_draft',NULL,1,NULL,?,NULL,?,?)",
    [saved.id,subject,BigInt(entry.amount_vnd),entry.vat_included?1:0,entry.source_document]));
   return {id:String(saved.id),revision:version(saved.revision),approval_state:String(saved.approval_state)};
  }),
  update:(entry,subject)=>transact("write",async tx=>{
   if(!isSubject(subject))throw Error("invalid_price_actor");
   validate(entry,true);
   const old=await rows(tx,"SELECT amount_vnd,vat_included,effective_from FROM "+BOOK+
    " WHERE id=? AND revision=? AND approval_state='draft'",[entry.id,entry.expected_revision]);
   if(old.length!==1||entry.effective_until!==null&&entry.effective_until<old[0].effective_from)
    throw Error("pricebook_conflict");
   const updated=await rows(tx,"UPDATE "+BOOK+" SET amount_vnd=?,vat_included=?,"+
    "vat_rate_bps=?,source_document=?,effective_until=?,revision=revision+1,updated_by=?,"+
    "updated_at=(strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z') "+
    "WHERE id=? AND revision=? AND approval_state='draft' "+
    "AND (? IS NULL OR ?>=effective_from) RETURNING id,revision,approval_state",
    [BigInt(entry.amount_vnd),entry.vat_included?1:0,entry.vat_rate_bps,entry.source_document,
     entry.effective_until,subject,entry.id,entry.expected_revision,
     entry.effective_until,entry.effective_until]);
   if(updated.length!==1)throw Error("pricebook_conflict");
   const saved=updated[0];
   await tx.execute(sql("INSERT INTO "+AUDIT+
    "(entry_id,actor_subject,action,old_revision,new_revision,old_amount_vnd,"+
    "new_amount_vnd,old_vat_included,new_vat_included,source_document) "+
    "VALUES(?,?,'update_draft',?,?,?,?,?,?,?)",
    [entry.id,subject,entry.expected_revision,version(saved.revision),
     old[0].amount_vnd,BigInt(entry.amount_vnd),asBoolean(old[0].vat_included)?1:0,
     entry.vat_included?1:0,entry.source_document]));
   return {id:String(saved.id),revision:version(saved.revision),approval_state:String(saved.approval_state)};
  })
 });
}
