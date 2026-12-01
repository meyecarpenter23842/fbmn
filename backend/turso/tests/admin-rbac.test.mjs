import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createClient} from "@libsql/client";
import {createAdminRbacRepository} from "../admin-rbac-repository.mjs";
import {PERMISSION_KEYS} from "../../admin-api/user-permissions.mjs";
const ddl=await readFile(new URL("../migrations/002-admin-rbac.sql",import.meta.url),"utf8");
const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
const directory={
 async findByEmail(email){return email==="new@example.test"?{id:"new",email}:email==="owner@example.test"?{id:"owner",email}:null;},
 async findBySubjects(ids){return ids.map(id=>({id,email:id+"@example.test",name:id,verified:true})).sort((a,b)=>a.email.localeCompare(b.email));}
};
async function fixture(t,identityDirectory=directory){
 const dir=await mkdtemp(join(tmpdir(),"fbmn-rbac-")),url=pathToFileURL(join(dir,"data.db")).href;
 const db=createClient({url});
 t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
 await db.executeMultiple(ddl);
 await db.execute("INSERT INTO fbmn_admin__channels VALUES('public_web','Website')");
 await db.execute("INSERT INTO fbmn_admin__principals(auth_subject,role,enabled,approved_by) VALUES('owner','owner',1,'migration'),('disabled','admin',0,'owner'),('viewer','viewer',1,'owner')");
 for(const key of PERMISSION_KEYS)await db.execute({sql:"INSERT INTO fbmn_admin__user01_permissions VALUES(?)",args:[key]});
 const repo=createAdminRbacRepository(env,()=>createClient({url}),identityDirectory);
 return {db,repo};
}
const payload=(overrides={})=>({actorSubject:"owner",email:"new@example.test",role:"viewer",enabled:true,permissions:["admin.catalogue.read"],channels:["public_web"],expectedRevision:null,...overrides});
test("eight reviewed Admin tables enforce owner uniqueness, enum, permissions, FK and expression index",async t=>{
 const {db}=await fixture(t);
 const names=(await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'fbmn_admin__%'")).rows;
 assert.equal(names.length,8);
 assert.equal(Number((await db.execute("PRAGMA foreign_keys")).rows[0].foreign_keys),1);
 for(const sql of [
 "INSERT INTO fbmn_admin__principals(auth_subject,role,approved_by) VALUES('o2','owner','x')",
 "INSERT INTO fbmn_admin__principals(auth_subject,role,approved_by) VALUES('bad','unknown','x')",
 "INSERT INTO fbmn_admin__principal_permissions VALUES('missing','admin.catalogue.read')",
 "INSERT INTO fbmn_admin__user01_permissions VALUES('admin.BAD')",
 "INSERT INTO fbmn_admin__config_revisions(resource_key,revision,value_json,actor_subject) VALUES('Upper',1,'{}','x')",
 "INSERT INTO fbmn_admin__config_revisions(resource_key,revision,value_json,actor_subject) VALUES('good',1,'[]','x')"
 ])await assert.rejects(db.execute(sql));
 await db.execute("INSERT INTO fbmn_admin__config_revisions(resource_key,revision,value_json,actor_subject) VALUES('good',1,'{}','x')");
 await assert.rejects(db.execute("INSERT INTO fbmn_admin__config_revisions(resource_key,revision,value_json,actor_subject) VALUES('good',1,'{}','x')"));
});
test("staff grant preserves subject, channels, permissions, revision and audit; denied and stale requests fail closed",async t=>{
 const {db,repo}=await fixture(t);
 assert.equal(await repo.loadActor("missing"),null);
 assert.equal((await repo.loadActor("disabled")).enabled,false);
 await assert.rejects(repo.saveStaff(payload({actorSubject:"disabled"})),e=>e.code==="42501");
 await assert.rejects(repo.saveStaff(payload({actorSubject:"viewer"})),e=>e.code==="42501");
 await assert.rejects(repo.saveStaff(payload({email:"owner@example.test"})),e=>e.code==="42501");
 await assert.rejects(repo.saveStaff(payload({role:"owner"})),e=>e.code==="22023");
 assert.deepEqual(await repo.saveStaff(payload()),{id:"new",role:"viewer",enabled:true,revision:1,action:"create"});
 assert.deepEqual(await repo.loadActor("new"),{role:"viewer",enabled:true,channels:["public_web"],permissions:["admin.catalogue.read"]});
 assert.deepEqual((await repo.listChannels("new")).map(r=>r.code),["public_web"]);
 await assert.rejects(repo.saveStaff(payload()),e=>e.code==="40001");
 assert.equal((await repo.saveStaff(payload({enabled:false,expectedRevision:1}))).revision,2);
 assert.equal((await repo.loadActor("new")).enabled,false);
 assert.equal(Number((await db.execute("SELECT count(*) n FROM fbmn_admin__user01_audit")).rows[0].n),2);
 const listed=await repo.listStaff("owner");
 assert.equal(listed.find(r=>r.id==="new").revision,2);
 await assert.rejects(repo.listStaff("viewer"),e=>e.code==="42501");
 await repo.recordAudit({subject:"viewer",action:"session.read",outcome:"allowed"});
 assert.equal(Number((await db.execute("SELECT count(*) n FROM fbmn_admin__audit_events")).rows[0].n),1);
});
test("audit insert failure rolls back principal and grant changes",async t=>{
 const {db,repo}=await fixture(t);
 await repo.saveStaff(payload());
 await db.execute("CREATE TRIGGER fail_staff BEFORE INSERT ON fbmn_admin__user01_audit BEGIN SELECT RAISE(ABORT,'synthetic'); END");
 await assert.rejects(repo.saveStaff(payload({expectedRevision:1,enabled:false,permissions:[],channels:[]})));
 assert.deepEqual(await repo.loadActor("new"),{role:"viewer",enabled:true,channels:["public_web"],permissions:["admin.catalogue.read"]});
 assert.equal(Number((await db.execute("SELECT revision FROM fbmn_admin__principals WHERE auth_subject='new'")).rows[0].revision),1);
});
test("revoked administrator is rechecked after external identity lookup and missing identity cannot grant",async t=>{
 let db;
 const f=await fixture(t,{...directory,async findByEmail(email){
   await db.execute("UPDATE fbmn_admin__principals SET enabled=0 WHERE auth_subject='owner'");
   return directory.findByEmail(email);
 }});
 db=f.db;
 await assert.rejects(f.repo.saveStaff(payload()),e=>e.code==="42501");
 assert.equal(await f.repo.loadActor("new"),null);
});
test("identity directory failure and mismatched lookup do not create a grant",async t=>{
 const {repo}=await fixture(t,{...directory,findByEmail:async()=>({id:"new",email:"other@example.test"})});
 await assert.rejects(repo.saveStaff(payload()),e=>e.code==="P0002");
 assert.equal(await repo.loadActor("new"),null);
});

test("staff listing fails closed on missing or repeated Auth directory subjects",async t=>{
 for(const findBySubjects of [
   async ids=>ids.slice(0,-1).map(id=>({id,email:id+"@example.test",name:id,verified:true})),
   async ids=>ids.map((_,i)=>({id:ids[0],email:ids[0]+"@example.test",name:ids[0],verified:true}))
 ]) {
   const {repo}=await fixture(t,{...directory,findBySubjects});
   await assert.rejects(repo.listStaff("owner"),error=>error.code==="rbac_invalid_identity");
 }
});
