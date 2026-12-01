// DB03: port the two staging-only customer grant procedures. Neon Auth is the
// identity authority; no Auth tables, password, session, token, or JWKS are copied.
// NOT wired to production Workers: requires Owner-authorized routing and parity.
import {tursoTargetConfig} from "./target-config.mjs";
const fail=code=>Object.assign(new Error("staging_access_unavailable"),{code});
const query=async(db,sql,args=[])=>(await db.execute({sql,args})).rows;
const validId=id=>typeof id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
const validSubject=s=>typeof s==="string"&&s.length>0&&s.length<=200&&s===s.trim()&&!s.includes("\0");
function verifyInput(requestId,actorSubject){
 if(!validId(requestId)||!validSubject(actorSubject))throw fail("invalid_input");
}
async function request(tx,id){
 const rows=await query(tx,"SELECT id,auth_subject,customer_id,requested_role,requested_by,status,approved_by,approved_at FROM futurebook__staging_access_requests WHERE id=?",[id]);
 if(rows.length!==1)throw fail("staging_request_unavailable");
 return rows[0];
}
async function owner(tx,subject){
 const rows=await query(tx,"SELECT role,enabled FROM fbmn_admin__principals WHERE auth_subject=?",[subject]);
 if(rows.length!==1||rows[0].role!=="owner"||Number(rows[0].enabled)!==1)throw fail("forbidden");
}
async function fixtureCustomer(tx,id){
 const rows=await query(tx,"SELECT customer_code,status FROM futurebook__customers WHERE id=?",[id]);
 if(rows.length!==1||rows[0].status!=="active"||
    typeof rows[0].customer_code!=="string"||!rows[0].customer_code.startsWith("PR14-TEST-"))
   throw fail("staging_customer_required");
}
export function createStagingAccessRepository(env,createClient,neonDirectory){
 const config=tursoTargetConfig(env);
 if(typeof createClient!=="function"||typeof neonDirectory?.subjectExists!=="function")
   throw fail("staging_dependencies_unavailable");
 async function transaction(mode,fn){
   const client=createClient(config);
   let tx;
   try{
     tx=await client.transaction(mode);
     if(Number((await query(tx,"PRAGMA foreign_keys"))[0]?.foreign_keys)!==1)
       throw fail("staging_foreign_keys_disabled");
     const result=await fn(tx);
     await tx.commit();
     return result;
   }catch(err){
     if(tx&&!tx.closed)await tx.rollback().catch(()=>{});
     throw err;
   }finally{try{tx?.close();}finally{client.close();}}
 }
 async function verifiedSubject(requestId){
   const subject=await transaction("read",async tx=>(await request(tx,requestId)).auth_subject);
   if(!validSubject(subject)||(await neonDirectory.subjectExists(subject))!==true)
     throw fail("unverified_neon_subject");
   // Re-check the request subject inside the write tx. Cross-provider identity
   // deletion is NOT atomic with Turso; the auth gateway must fail closed too.
   return subject;
 }
 return Object.freeze({
   async approve({requestId,actorSubject}){
     verifyInput(requestId,actorSubject);
     // Reject unauthorized subjects before any Neon Auth directory lookup.
     await transaction("read",tx=>owner(tx,actorSubject));
     const verified=await verifiedSubject(requestId);
     return transaction("write",async tx=>{
       await owner(tx,actorSubject);
       const r=await request(tx,requestId);
       if(r.auth_subject!==verified||r.status!=="pending"||
          r.requested_by===actorSubject||r.requested_role!=="customer")
         throw fail("staging_separation_required");
       await fixtureCustomer(tx,r.customer_id);
       const update=await tx.execute({sql:"UPDATE futurebook__staging_access_requests SET status='approved',approved_by=?,approved_at=strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z' WHERE id=? AND status='pending' AND requested_by<>? AND auth_subject=?",
         args:[actorSubject,requestId,actorSubject,verified]});
       if(update.rowsAffected!==1)throw fail("staging_revision_conflict");
       return true;
     });
   },
   async activate({requestId,actorSubject}){
     verifyInput(requestId,actorSubject);
     // Reject unauthorized subjects before any Neon Auth directory lookup.
     await transaction("read",tx=>owner(tx,actorSubject));
     const verified=await verifiedSubject(requestId);
     return transaction("write",async tx=>{
       await owner(tx,actorSubject);
       const r=await request(tx,requestId);
       if(r.auth_subject!==verified||r.status!=="approved"||
          !r.approved_by||r.approved_by===r.requested_by||
          r.requested_role!=="customer")throw fail("staging_approval_required");
       await fixtureCustomer(tx,r.customer_id);
       if((await query(tx,"SELECT 1 FROM futurebook__user_access WHERE auth_subject=? LIMIT 1",[verified])).length)
         throw fail("preexisting_access_requires_review");
       const stamp=(await query(tx,"SELECT strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z' AS granted, strftime('%Y-%m-%dT%H:%M:%f','now','+30 minutes') || '000Z' AS expires"))[0];
       if(!stamp?.granted||!stamp?.expires)throw fail("staging_clock_unavailable");
       await tx.execute({sql:"INSERT INTO futurebook__user_access(auth_subject,role,customer_id,is_active,granted_by,granted_at,expires_at) VALUES(?,'customer',?,1,?,?,?)",
         args:[verified,r.customer_id,"PR15:"+requestId,stamp.granted,stamp.expires]});
       const updated=await tx.execute({sql:"UPDATE futurebook__staging_access_requests SET status='active',activated_at=?,grant_expires_at=? WHERE id=? AND status='approved' AND auth_subject=?",
         args:[stamp.granted,stamp.expires,requestId,verified]});
       if(updated.rowsAffected!==1)throw fail("staging_revision_conflict");
       return stamp.expires;
     });
   }
 });
}
