import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createClient} from "@libsql/client";
import {createStagingAccessRepository} from "../staging-access-repository.mjs";
const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
const requestId="12345678-1234-4123-8123-123456789abc";
const futurebook=await readFile(new URL("../migrations/006-futurebook.sql",import.meta.url),"utf8");
const rbac=await readFile(new URL("../migrations/002-admin-rbac.sql",import.meta.url),"utf8");
async function fixture(t,directory={subjectExists:async s=>s==="auth-subject"}){
 const dir=await mkdtemp(join(tmpdir(),"fbmn-staging-grants-"));
 const url=pathToFileURL(join(dir,"db.sqlite")).href;
 const db=createClient({url});
 t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
 await db.executeMultiple(rbac);await db.executeMultiple(futurebook);
 await db.execute("INSERT INTO fbmn_admin__principals(auth_subject,role,enabled,approved_by) VALUES('owner','owner',1,'migration'),('requester','viewer',1,'owner')");
 await db.execute("INSERT INTO futurebook__customers(customer_code,display_name,customer_type,status) VALUES('PR14-TEST-01','Test dealer','dealer','active')");
 const customer=(await db.execute("SELECT id FROM futurebook__customers")).rows[0].id;
 await db.execute({sql:"INSERT INTO futurebook__staging_access_requests(id,auth_subject,customer_id,request_reason,requested_by) VALUES(?,?,?,?,?)",args:[requestId,"auth-subject",customer,"test","requester"]});
 return {db,customer,repo:createStagingAccessRepository(env,()=>createClient({url}),directory)};
}
const owner={requestId,actorSubject:"owner"};
test("staging approval, Neon subject verification, and 30-minute grants are atomic",async t=>{
 const {db,repo,customer}=await fixture(t);
 await assert.rejects(repo.approve({...owner,actorSubject:"requester"}),e=>e.code==="forbidden");
 await assert.rejects(repo.activate(owner),e=>e.code==="staging_approval_required");
 assert.equal(await repo.approve(owner),true);
 const approved=(await db.execute("SELECT status,approved_by FROM futurebook__staging_access_requests")).rows[0];
 assert.equal(approved.status,"approved");assert.equal(approved.approved_by,"owner");
 await assert.rejects(repo.approve(owner),e=>e.code==="staging_separation_required");
 const expires=await repo.activate(owner);
 assert.match(expires,/^20[0-9]{2}-[0-9]{2}-[0-9]{2}T/);
 const rows=(await db.execute("SELECT auth_subject,role,customer_id,is_active,granted_by,granted_at,expires_at FROM futurebook__user_access")).rows;
 assert.equal(rows.length,1);assert.equal(rows[0].auth_subject,"auth-subject");assert.equal(rows[0].customer_id,customer);
 assert.equal(rows[0].role,"customer");assert.equal(Number(rows[0].is_active),1);
 assert.equal(rows[0].granted_by,"PR15:"+requestId);assert.equal(rows[0].expires_at,expires);
 assert.equal(Date.parse(expires)-Date.parse(rows[0].granted_at),30*60*1000);
 assert.equal((await db.execute("SELECT status FROM futurebook__staging_access_requests")).rows[0].status,"active");
 await assert.rejects(repo.activate(owner),e=>e.code==="staging_approval_required");
});
test("missing Neon Auth subject leaves staging request untouched",async t=>{
 const {db,repo}=await fixture(t,{subjectExists:async()=>false});
 await assert.rejects(repo.approve(owner),e=>e.code==="unverified_neon_subject");
 assert.equal((await db.execute("SELECT status FROM futurebook__staging_access_requests")).rows[0].status,"pending");
});
test("separate reviewer, active test fixture and revoked Owner are mandatory",async t=>{
 const {db,repo}=await fixture(t);
 await db.execute("UPDATE futurebook__staging_access_requests SET requested_by='owner'");
 await assert.rejects(repo.approve(owner),e=>e.code==="staging_separation_required");
 await db.execute("UPDATE futurebook__staging_access_requests SET requested_by='requester'");
 await db.execute("UPDATE futurebook__customers SET status='inactive'");
 await assert.rejects(repo.approve(owner),e=>e.code==="staging_customer_required");
 await db.execute("UPDATE futurebook__customers SET status='active'");
 await db.execute("UPDATE fbmn_admin__principals SET enabled=0 WHERE auth_subject='owner'");
 await assert.rejects(repo.approve(owner),e=>e.code==="forbidden");
});
test("identity change and Owner revocation while Neon is queried fail closed",async t=>{
 let source;
 const {db,repo}=await fixture(t,{subjectExists:async()=>{await source.execute("UPDATE futurebook__staging_access_requests SET auth_subject='changed'");return true;}});
 source=db;
 await assert.rejects(repo.approve(owner),e=>e.code==="staging_separation_required");
 await db.execute("UPDATE futurebook__staging_access_requests SET auth_subject='auth-subject'");
 let holder;
 const g=await fixture(t,{subjectExists:async()=>{await holder.execute("UPDATE fbmn_admin__principals SET enabled=0 WHERE auth_subject='owner'");return true;}});
 holder=g.db;
 await assert.rejects(g.repo.approve(owner),e=>e.code==="forbidden");
});
test("pre-existing customer access and failed grant insertion never activate requests",async t=>{
 const {db,repo,customer}=await fixture(t);
 assert.equal(await repo.approve(owner),true);
 await db.execute({sql:"INSERT INTO futurebook__user_access(auth_subject,role,customer_id) VALUES('auth-subject','customer',?)",args:[customer]});
 await assert.rejects(repo.activate(owner),e=>e.code==="preexisting_access_requires_review");
 assert.equal((await db.execute("SELECT status FROM futurebook__staging_access_requests")).rows[0].status,"approved");
 await db.execute("DELETE FROM futurebook__user_access WHERE auth_subject='auth-subject'");
 await db.execute("CREATE TRIGGER fail_grant BEFORE INSERT ON futurebook__user_access BEGIN SELECT RAISE(ABORT,'synthetic_failure'); END");
 await assert.rejects(repo.activate(owner));
 assert.equal((await db.execute("SELECT status FROM futurebook__staging_access_requests")).rows[0].status,"approved");
 assert.equal(Number((await db.execute("SELECT count(*) AS n FROM futurebook__user_access")).rows[0].n),0);
});

test("unauthorized caller cannot query Neon Auth directory",async t=>{
 let hits=0;
 const {repo}=await fixture(t,{subjectExists:async()=>{hits++;return true;}});
 await assert.rejects(repo.approve({requestId,actorSubject:"requester"}),e=>e.code==="forbidden");
 await assert.rejects(repo.activate({requestId,actorSubject:"requester"}),e=>e.code==="forbidden");
 assert.equal(hits,0);
});
