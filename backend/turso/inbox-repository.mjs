// DB05 private Admin inbox; never reachable from public Worker RPC.
// Preserves 90-day minimization, status compare-and-swap and audit durability.
import {tursoTargetConfig} from "./target-config.mjs";
const DEFINITIONS=Object.freeze({
 contact:{table:"fbmn_catalog_private__contact_requests",audit:"fbmn_catalog_private__contact_request_audit",
  cols:"id,name,company,email,phone,province,customer_group,interests,message,status,consent_at,created_at,updated_at"},
 outsourcing:{table:"fbmn_catalog_private__outsourcing_requests",audit:"fbmn_catalog_private__outsourcing_request_audit",
  cols:"id,name,email,phone,product_type,specifications,quantity,desired_date,details,status,consent_at,created_at,updated_at"}
});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowed=x=>typeof x==="string"&&x.length>0&&x.length<=200&&!x.includes("\0");
const stmt=(sql,args=[])=>({sql,args});
const asDate=x=>new Date(x).toISOString();
function item(kind,row){
 const common={id:String(row.id),name:String(row.name),email:String(row.email),phone:String(row.phone),
  status:String(row.status),consentAt:asDate(row.consent_at),
  createdAt:asDate(row.created_at),updatedAt:asDate(row.updated_at)};
 if(kind==="contact"){
  if(typeof row.interests!=="string"||row.interests.length>2000)throw Error("inbox_unavailable");
  const interests=JSON.parse(row.interests);
  if(!Array.isArray(interests)||interests.length>8||interests.some(x=>typeof x!=="string"))
   throw Error("inbox_unavailable");
  return {...common,company:String(row.company),province:String(row.province),
   customerGroup:String(row.customer_group),interests,message:String(row.message)};
 }
 return {...common,productType:String(row.product_type),specifications:String(row.specifications),
  quantity:String(row.quantity),desiredDate:String(row.desired_date),details:String(row.details)};
}
export function createAdminInboxRepository(env,createClient){
 const config=tursoTargetConfig(env);
 if(typeof createClient!=="function")throw Error("inbox_unavailable");
 const query=async(tx,sql,args=[])=> (await tx.execute(stmt(sql,args))).rows;
 async function run(work){
  const db=createClient(config);let tx;
  try{
   tx=await db.transaction("write"); // expires and changes are serialized with audits.
   const value=await work(tx);
   await tx.commit();return value;
  }catch(error){if(tx&&!tx.closed)await tx.rollback().catch(()=>{});throw error;}
  finally{try{tx?.close();}finally{db.close();}}
 }
 const forKind=kind=>{
  const def=DEFINITIONS[kind];
  return Object.freeze({
   list:(page,subject)=>run(async tx=>{
    if(!Number.isSafeInteger(page)||page<1||page>100||!allowed(subject))
     throw Error("inbox_unavailable");
    const expired=await query(tx,"DELETE FROM "+def.table+
     " WHERE created_at<(strftime('%Y-%m-%dT%H:%M:%f','now','-90 days') || '000Z') RETURNING id");
    for(const row of expired)await tx.execute(stmt("INSERT INTO "+def.audit+
     "(request_id,operation,actor_subject) VALUES(?,'expire',?)",[row.id,subject]));
    const listed=await query(tx,"SELECT "+def.cols+" FROM "+def.table+
     " ORDER BY created_at DESC,id DESC LIMIT 51 OFFSET ?",[(page-1)*50]);
    return {requests:listed.slice(0,50).map(row=>item(kind,row)),
     page,hasMore:listed.length>50};
   }),
   change:(request,subject)=>run(async tx=>{
    if(!allowed(subject)||!request||typeof request!=="object"||
     !UUID.test(request.id)||!["set_status","delete"].includes(request.operation)||
     !["new","handled"].includes(request.expectedStatus)||
     (request.operation==="set_status"&&!["new","handled"].includes(request.status)))
      throw Error("inbox_unavailable");
    const found=await query(tx,"SELECT status FROM "+def.table+" WHERE id=?",[request.id]);
    if(!found.length)return {error:"not_found"};
    const current=found[0].status;
    if(current!==request.expectedStatus)return {error:"revision_conflict"};
    if(request.operation==="delete"){
     const deleted=await tx.execute(stmt("DELETE FROM "+def.table+" WHERE id=?",[request.id]));
     if(deleted.rowsAffected!==1)throw Error("revision_conflict");
     await tx.execute(stmt("INSERT INTO "+def.audit+
      "(request_id,operation,actor_subject) VALUES(?,'delete',?)",[request.id,subject]));
     return {deleted:true};
    }
    if(request.status===current)return {id:request.id,status:current};
    const updated=await tx.execute(stmt("UPDATE "+def.table+
     " SET status=?,updated_by=?,updated_at=(strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')"+
     " WHERE id=? AND status=?",[request.status,subject,request.id,current]));
    if(updated.rowsAffected!==1)throw Error("revision_conflict");
    await tx.execute(stmt("INSERT INTO "+def.audit+
     "(request_id,operation,actor_subject) VALUES(?,?,?)",
     [request.id,request.status==="handled"?"handled":"reopen",subject]));
    return {id:request.id,status:request.status};
   })
  });
 };
 return Object.freeze({contact:forKind("contact"),outsourcing:forKind("outsourcing")});
}
