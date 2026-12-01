import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";

const migrations=["001-app-download.sql","002-admin-rbac.sql","003-catalogue.sql","004-web-settings.sql","005-public-content.sql","006-futurebook.sql","007-private-pricing.sql","008-contact-chatbot.sql","009-cms-catalogue.sql","010-ceo-chat.sql","011-public-views.sql"];
test("all timestamps and DATE validity checks use reviewed canonical SQLite semantics",async()=>{
 let utcDefaults=0,calendarChecks=0;
 for(const file of migrations){
  const sql=await readFile(new URL("../migrations/"+file,import.meta.url),"utf8");
  assert.doesNotMatch(sql,/%fZ','now'/);
  const clockFloors=(sql.match(/strftime\('%Y-%m-%dT%H:%M:%f','now'\) \|\| '000Z'/g)||[]).length;
  if(file==="011-public-views.sql"){
   // The 14 current-time floor gates are not table DEFAULT expressions.
   assert.equal(clockFloors,14);
   assert.equal((sql.match(/strftime\('%Y-%m-%dT%H:%M:%f','now','\+0\.001 seconds'\) \|\| '000Z'/g)||[]).length,11);
  }else utcDefaults+=clockFloors;
  calendarChecks+=(sql.match(/coalesce\(date\([a-z_]+,'\+0 days'\)=[a-z_]+,0\)/g)||[]).length;
 }
 assert.equal(utcDefaults,87);
 assert.equal(calendarChecks,10);
});
test("imported PostgreSQL time sorts against SQLite writes by instant, not separator",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 const sql=await readFile(new URL("../migrations/002-admin-rbac.sql",import.meta.url),"utf8");
 await db.executeMultiple(sql);
 const r=await db.execute("SELECT strftime('%Y-%m-%dT%H:%M:%f','2026-12-01T00:01:00.123Z') || '000Z' AS stamp");
 assert.equal(r.rows[0].stamp,"2026-12-01T00:01:00.123000Z");
 await db.execute({sql:"INSERT INTO fbmn_admin__audit_events(auth_subject,action,outcome,created_at) VALUES(?,?,?,?)",args:["early","session.read","allowed",r.rows[0].stamp]});
 await db.execute({sql:"INSERT INTO fbmn_admin__audit_events(auth_subject,action,outcome,created_at) VALUES(?,?,?,?)",args:["late","session.read","allowed","2026-12-01T23:00:00.123456Z"]});
 const rows=(await db.execute("SELECT auth_subject FROM fbmn_admin__audit_events ORDER BY created_at DESC")).rows;
 assert.deepEqual(rows.map(r=>r.auth_subject),["late","early"]);
 await db.execute("INSERT INTO fbmn_admin__audit_events(auth_subject,action,outcome) VALUES('default','session.read','allowed')");
 const stamp=(await db.execute("SELECT created_at FROM fbmn_admin__audit_events WHERE auth_subject='default'")).rows[0].created_at;
 assert.match(stamp,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
});
