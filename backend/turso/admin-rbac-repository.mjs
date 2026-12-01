// DB03: business authorization only. Neon Auth remains the identity authority.
// This repository is intentionally not wired into live Workers until every
// Admin/CEO permission reader and writer can cut over together.
import {tursoTargetConfig} from "./target-config.mjs";
import {allowed,validStaffPayload,ROLES} from "../admin-api/user-permissions.mjs";
const prefix="fbmn_admin__";
const roles=new Set(["owner",...ROLES]);
const statement=(sql,args=[])=>({sql,args});
const fail=code=>Object.assign(new Error("rbac_operation_failed"),{code});
const validSubject=s=>typeof s==="string"&&s.length>0&&s.length<=200&&!s.includes("\0");
const bool=v=>{if(v===1||v===1n)return true;if(v===0||v===0n)return false;throw fail("rbac_invalid_boolean");};
const revision=v=>{const n=Number(v);if((typeof v!=="number"&&typeof v!=="bigint")||!Number.isSafeInteger(n)||n<1||n>2147483647)throw fail("rbac_invalid_revision");return n;};
async function rows(db,sql,args=[]){return (await db.execute(statement(sql,args))).rows;}
async function actor(db,subject){
 if(!validSubject(subject))return null;
 const found=await rows(db,"SELECT role,enabled,revision FROM "+prefix+"principals WHERE auth_subject=?",[subject]);
 if(found.length===0)return null;
 if(found.length!==1||!roles.has(found[0].role))throw fail("rbac_invalid_actor");
 const channels=await rows(db,"SELECT channel_code FROM "+prefix+"principal_channels WHERE auth_subject=? ORDER BY channel_code",[subject]);
 const permissions=await rows(db,"SELECT permission_key FROM "+prefix+"principal_permissions WHERE auth_subject=? ORDER BY permission_key",[subject]);
 return {role:found[0].role,enabled:bool(found[0].enabled),revision:revision(found[0].revision),channels:channels.map(r=>r.channel_code),permissions:permissions.map(r=>r.permission_key)};
}
async function authorized(db,subject){
 const a=await actor(db,subject);
 if(!allowed(a,"admin.users.manage"))throw fail("42501");
 return a;
}
function validateGrant(input){
 if(!input||!validSubject(input.actorSubject)||typeof input.email!=="string"||input.email.length>200||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email))throw fail("22023");
 const update=input.expectedRevision!==null;
 if(update&&(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>2147483647))throw fail("22023");
 const payload={email:input.email,name:"Auth identity",role:input.role,enabled:input.enabled,permissions:input.permissions,channels:input.channels,revision:input.expectedRevision};
 if(!validStaffPayload(payload,{update})||input.permissions.length>19)throw fail("22023");
}
function identityRecord(value,expectedEmail){
 if(!value||!validSubject(value.id)||typeof value.email!=="string"||value.email.trim().toLowerCase()!==expectedEmail)throw fail("P0002");
 return value.id;
}
export function createAdminRbacRepository(env,createClient,identityDirectory){
 const config=tursoTargetConfig(env);
 if(typeof createClient!=="function")throw fail("rbac_unavailable");
 async function transaction(mode,work){
   const client=createClient(config);
   let tx;
   try{
     tx=await client.transaction(mode);
     const fk=await rows(tx,"PRAGMA foreign_keys");
     if(Number(fk[0]?.foreign_keys)!==1)throw fail("rbac_foreign_keys_disabled");
     const result=await work(tx);
     await tx.commit();
     return result;
   }catch(error){
     if(tx&&!tx.closed)await tx.rollback().catch(()=>{});
     throw error;
   }finally{try{tx?.close();}finally{client.close();}}
 }
 const loadActor=subject=>transaction("read",async tx=>{
   const value=await actor(tx,subject);
   if(!value)return null;
   const {revision:_,...response}=value;return response;
 });
 return Object.freeze({
   loadActor,
   // Do not trust an isAdmin flag from the caller; resolve the current role.
   listChannels:subject=>transaction("read",async tx=>{
     const a=await actor(tx,subject);
     if(!a?.enabled)throw fail("42501");
     const all=await rows(tx,"SELECT code,label FROM "+prefix+"channels ORDER BY code");
     return ["admin","owner"].includes(a.role)?all:all.filter(r=>a.channels.includes(r.code));
   }),
   recordAudit:({subject,action,outcome})=>transaction("write",async tx=>{
     if(!validSubject(subject))throw fail("22023");
     await tx.execute(statement("INSERT INTO "+prefix+"audit_events(auth_subject,action,outcome) VALUES(?,?,?)",[subject,action,outcome]));
   }),
   // Directory is a narrow server-only read interface; no credentials, sessions,
   // or Auth writes are accepted. Re-check authorization inside the write tx.
   saveStaff:async input=>{
     validateGrant(input);
     await transaction("read",tx=>authorized(tx,input.actorSubject));
     if(typeof identityDirectory?.findByEmail!=="function")throw fail("rbac_identity_unavailable");
     const email=input.email.trim().toLowerCase();
     const subject=identityRecord(await identityDirectory.findByEmail(email),email);
     if(subject===input.actorSubject)throw fail("42501");
     return transaction("write",async tx=>{
       await authorized(tx,input.actorSubject);
       const before=await actor(tx,subject);
       if(before?.role==="owner")throw fail("42501");
       if((before?.revision??null)!==input.expectedRevision)throw fail("40001");
       for(const permission of input.permissions){
         if((await rows(tx,"SELECT permission_key FROM "+prefix+"user01_permissions WHERE permission_key=?",[permission])).length!==1)throw fail("22023");
       }
       for(const channel of input.channels){
         if((await rows(tx,"SELECT code FROM "+prefix+"channels WHERE code=?",[channel])).length!==1)throw fail("22023");
       }
       let rev=1,action="create";
       if(before){
         action="update";rev=before.revision+1;
         const result=await tx.execute(statement("UPDATE "+prefix+"principals SET role=?,enabled=?,approved_by=?,approved_at=strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z',revision=revision+1 WHERE auth_subject=? AND revision=? AND role<>'owner'",[input.role,Number(input.enabled),input.actorSubject,subject,before.revision]));
         if(result.rowsAffected!==1)throw fail("40001");
       }else{
         await tx.execute(statement("INSERT INTO "+prefix+"principals(auth_subject,role,enabled,approved_by) VALUES(?,?,?,?)",[subject,input.role,Number(input.enabled),input.actorSubject]));
       }
       await tx.execute(statement("DELETE FROM "+prefix+"principal_permissions WHERE auth_subject=?",[subject]));
       for(const p of input.permissions)await tx.execute(statement("INSERT INTO "+prefix+"principal_permissions(auth_subject,permission_key) VALUES(?,?)",[subject,p]));
       await tx.execute(statement("DELETE FROM "+prefix+"principal_channels WHERE auth_subject=?",[subject]));
       for(const c of input.channels)await tx.execute(statement("INSERT INTO "+prefix+"principal_channels(auth_subject,channel_code) VALUES(?,?)",[subject,c]));
       await tx.execute(statement("INSERT INTO "+prefix+"user01_audit(actor_subject,target_subject,action,role,enabled) VALUES(?,?,?,?,?)",[input.actorSubject,subject,action,input.role,Number(input.enabled)]));
       return {id:subject,role:input.role,enabled:input.enabled,revision:rev,action};
     });
   },
   listStaff:async subject=>transaction("read",async tx=>{
     await authorized(tx,subject);
     if(typeof identityDirectory?.findBySubjects!=="function")throw fail("rbac_identity_unavailable");
     const principals=await rows(tx,"SELECT auth_subject FROM "+prefix+"principals ORDER BY auth_subject");
     const subjects=principals.map(r=>r.auth_subject);
     if(!subjects.length)return [];
     const identities=await identityDirectory.findBySubjects(subjects);
     if(!Array.isArray(identities))throw fail("rbac_identity_unavailable");
     const seen=new Set(),permitted=new Set(subjects),result=[];
     // Directory must return only requested nonsecret fields, ordered by Neon email.
     for(const u of identities){
       if(!u||!permitted.has(u.id)||seen.has(u.id)||typeof u.email!=="string"||typeof u.name!=="string"||typeof u.verified!=="boolean")throw fail("rbac_invalid_identity");
       seen.add(u.id);
       const a=await actor(tx,u.id);
       if(!a)throw fail("rbac_invalid_actor");
       result.push({id:u.id,email:u.email,name:u.name,verified:u.verified,...a});
     }
     // A partial Neon Auth directory response must never hide an enabled grant.
     if(seen.size!==permitted.size)throw fail("rbac_invalid_identity");
     return result;
   })
 });
}
