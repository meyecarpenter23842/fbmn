import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
import {createAdminInboxRepository} from "../inbox-repository.mjs";
import {inboxMode,tursoInbox} from "../../admin-api/turso-inbox.mjs";

const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
const schema=await readFile(new URL("../migrations/008-contact-chatbot.sql",import.meta.url),"utf8");
async function fixture(t){
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 await db.executeMultiple(schema);
 const repo=createAdminInboxRepository(env,()=>({transaction:mode=>db.transaction(mode),close(){}}));
 return {db,repo};
}
async function seedContact(db){
 const result=await db.execute({
  sql:"INSERT INTO fbmn_catalog_private__contact_requests(name,company,email,phone,province,customer_group,interests,message) VALUES(?,?,?,?,?,?,?,?) RETURNING id",
  args:["Đại lý","Công ty","daily@example.test","84909123456","79","Đại lý",'["Tập vở học sinh"]',"Nhu cầu mua tập"]});
 return result.rows[0].id;
}
async function seedOutsourcing(db){
 const result=await db.execute({
  sql:"INSERT INTO fbmn_catalog_private__outsourcing_requests(name,email,product_type,details) VALUES(?,?,?,?) RETURNING id",
  args:["Nhà sách","nhasach@example.test","Sổ tay","Gia công theo mẫu"]});
 return result.rows[0].id;
}
test("private contact inbox keeps consent and PII inside Admin boundary and status audit atomic",async t=>{
 const {db,repo}=await fixture(t),id=await seedContact(db);
 const list=await repo.contact.list(1,"owner");
 assert.equal(list.requests.length,1);
 assert.equal(list.requests[0].id,id);
 assert.equal(list.requests[0].phone,"84909123456");
 assert.deepEqual(list.requests[0].interests,["Tập vở học sinh"]);
 assert.match(list.requests[0].consentAt,/Z$/);
 assert.deepEqual(await repo.contact.change({id,operation:"set_status",expectedStatus:"new",status:"handled"},"owner"),
  {id,status:"handled"});
 assert.equal((await db.execute("SELECT status FROM fbmn_catalog_private__contact_requests")).rows[0].status,"handled");
 const audit="SELECT operation FROM fbmn_catalog_private__contact_request_audit ORDER BY id";
 assert.deepEqual((await db.execute(audit)).rows.map(x=>x.operation),["handled"]);
 assert.deepEqual(await repo.contact.change({id,operation:"set_status",expectedStatus:"new",status:"handled"},"owner"),
  {error:"revision_conflict"});
 assert.deepEqual(await repo.contact.change({id,operation:"delete",expectedStatus:"handled"},"owner"),{deleted:true});
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__contact_requests")).rows[0].n,0n);
 assert.deepEqual((await db.execute(audit)).rows.map(x=>x.operation),["handled","delete"]);
});
test("Owner reading inbox atomically deletes records older than 90 days and audits expiration",async t=>{
 const {db,repo}=await fixture(t),id=await seedOutsourcing(db);
 await db.execute({sql:"UPDATE fbmn_catalog_private__outsourcing_requests SET created_at=(strftime('%Y-%m-%dT%H:%M:%f','now','-91 days') || '000Z') WHERE id=?",args:[id]});
 const result=await repo.outsourcing.list(1,"owner");
 assert.deepEqual(result,{requests:[],page:1,hasMore:false});
 const audit=(await db.execute("SELECT request_id,operation,actor_subject FROM fbmn_catalog_private__outsourcing_request_audit")).rows;
 assert.equal(audit.length,1);
 assert.deepEqual([audit[0].request_id,audit[0].operation,audit[0].actor_subject],[id,"expire","owner"]);
});
test("private outsourcing update is optimistic and leaves no partial audit if write fails",async t=>{
 const {db,repo}=await fixture(t),id=await seedOutsourcing(db);
 assert.deepEqual(await repo.outsourcing.change({id,operation:"set_status",expectedStatus:"new",status:"new"},"owner"),
  {id,status:"new"});
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__outsourcing_request_audit")).rows[0].n,0n);
 await db.execute("CREATE TRIGGER fail_inbox BEFORE INSERT ON fbmn_catalog_private__outsourcing_request_audit BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
 await assert.rejects(repo.outsourcing.change({id,operation:"set_status",expectedStatus:"new",status:"handled"},"owner"));
 assert.equal((await db.execute("SELECT status FROM fbmn_catalog_private__outsourcing_requests")).rows[0].status,"new");
 await assert.rejects(repo.outsourcing.list(0,"owner"),/inbox_unavailable/);
});
test("Admin inbox remains Neon by default and invalid flags cannot enable Turso",async()=>{
 assert.equal(inboxMode({},"FBMN_ADMIN_CONTACT_INBOX_DB"),"neon");
 assert.throws(()=>inboxMode({FBMN_ADMIN_CONTACT_INBOX_DB:"invalid"},"FBMN_ADMIN_CONTACT_INBOX_DB"));
 assert.throws(()=>inboxMode({},"FBMN_ADMIN_UNKNOWN"));
 await assert.rejects(tursoInbox({}),/inbox_unavailable/);
 await assert.rejects(tursoInbox({FBMN_ADMIN_CONTACT_INBOX_DB:"turso"},()=>{}),/missing_turso_configuration/);
});
