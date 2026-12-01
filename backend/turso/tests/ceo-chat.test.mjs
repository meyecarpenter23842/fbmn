import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
const ddl=await readFile(new URL("../migrations/010-ceo-chat.sql",import.meta.url),"utf8");
test("CEO, push, GSC OAuth and chat business tables enforce opaque secret/fk checks",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());await db.executeMultiple(ddl);
 const names=["ceo_ads_approvals","ceo_ads_audit","ceo_ads_connections","ceo_ads_drafts","ceo_gsc_oauth_grants","ceo_inbox_reads","ceo_mail_catalog","ceo_mail_scan","ceo_push_delivery_receipts","ceo_push_events","ceo_push_subscriptions","ceo_request_reads","chat_conversations","chat_turns"];
 for(const name of names)assert.equal((await db.execute({sql:"SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name=?",args:["fbmn_catalog_private__"+name]})).rows[0].n,1n);
 await assert.rejects(db.execute({sql:"INSERT INTO fbmn_catalog_private__ceo_gsc_oauth_grants(owner_subject,ciphertext) VALUES(?,?)",args:["owner","plaintext-token"]}));
 await db.execute({sql:"INSERT INTO fbmn_catalog_private__ceo_gsc_oauth_grants(owner_subject,ciphertext) VALUES(?,?)",args:["owner","v1."+"a".repeat(40)]});
 await assert.rejects(db.execute({sql:"INSERT INTO fbmn_catalog_private__ceo_ads_approvals(approval_hash,owner_subject,action,customer_id,currency,preview,status) VALUES(?,?,?,?,?,?,?)",args:["a".repeat(64),"owner","budget","12345","USD","{}","in_flight"]}));
 await db.execute({sql:"INSERT INTO fbmn_catalog_private__ceo_ads_approvals(approval_hash,owner_subject,action,customer_id,currency,preview,status) VALUES(?,?,?,?,?,?,?)",args:["a".repeat(64),"owner","budget","1234567890","USD","{}","in_flight"]});
 await db.execute({sql:"INSERT INTO fbmn_catalog_private__chat_conversations(session_id) VALUES(?)",args:["a".repeat(36)]});
 const chat=(await db.execute("SELECT session_id FROM fbmn_catalog_private__chat_conversations")).rows[0].session_id;
 await db.execute({sql:"INSERT INTO fbmn_catalog_private__chat_turns(session_id,question,answer) VALUES(?,?,?)",args:[chat,"Tư vấn giấy in","Đã nhận thông tin"]});
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_catalog_private__chat_turns_fts WHERE fbmn_catalog_private__chat_turns_fts MATCH 'giấy'")).rows[0].n,1n);
 await db.execute({sql:"INSERT INTO fbmn_catalog_private__chat_turns(session_id,question,answer) VALUES(?,?,?)",
  args:[chat,"Công việc in giấy","Đã nhận"]});
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_catalog_private__chat_turns_fts WHERE fbmn_catalog_private__chat_turns_fts MATCH 'công'")).rows[0].n,1n);
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_catalog_private__chat_turns_fts WHERE fbmn_catalog_private__chat_turns_fts MATCH 'cong'")).rows[0].n,0n);
 assert.equal((await db.execute("SELECT count(*) AS n FROM fbmn_catalog_private__chat_turns_fts WHERE fbmn_catalog_private__chat_turns_fts MATCH 'giay'")).rows[0].n,0n);
 await assert.rejects(db.execute({sql:"INSERT INTO fbmn_catalog_private__chat_turns(session_id,question) VALUES(?,?)",args:["bad-session","Xin chào"]}));
 await assert.rejects(db.execute({sql:"INSERT INTO fbmn_catalog_private__ceo_push_subscriptions(endpoint,owner_subject,p256dh,auth) VALUES(?,?,?,?)",args:["short","owner","a".repeat(90),"a".repeat(20)]}));
});
