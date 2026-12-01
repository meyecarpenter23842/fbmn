import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
const ddl=await readFile(new URL("../migrations/008-contact-chatbot.sql",import.meta.url),"utf8");
test("six intake/chatbot tables preserve consent, province/group allowlists and typed interests",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());await db.executeMultiple(ddl);
 assert.equal((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'fbmn_catalog_private__contact%' OR name LIKE 'fbmn_catalog_private__outsourcing%' OR name LIKE 'fbmn_catalog_private__website_chatbot%')")).rows.length,6);
 const sql="INSERT INTO fbmn_catalog_private__contact_requests(name,company,email,phone,province,customer_group,interests,message) VALUES(?,?,?,?,?,?,?,?)";
 const row=["Khách hàng","Công ty","khach@example.test","","79","Đại lý",'["Tập vở học sinh"]',"Nhu cầu mua"];
 await db.execute({sql,args:row});
 const stored=(await db.execute("SELECT name,province,customer_group,interests,status FROM fbmn_catalog_private__contact_requests")).rows[0];
 assert.equal(stored.province,"79");assert.equal(stored.interests,'["Tập vở học sinh"]');assert.equal(stored.status,"new");
 for(const ix of [4,5,6]) {const bad=[...row];bad[ix]=ix===4?"XX":ix===5?"Unknown":'[1]';await assert.rejects(db.execute({sql,args:bad}));}
 await assert.rejects(db.execute({sql,args:[...row.slice(0,6),'["Bánh kẹo"]',row[7]]}));
 await assert.rejects(db.execute({sql,args:[...row.slice(0,6),'[null]',row[7]]}));
 await assert.rejects(db.execute({sql,args:[...row.slice(0,6),'[]',row[7]]}));
 await db.execute("INSERT INTO fbmn_catalog_private__website_chatbot_config(updated_by) VALUES('owner')");
 assert.equal((await db.execute("SELECT config FROM fbmn_catalog_private__website_chatbot_config")).rows[0].config,"{}");
 await assert.rejects(db.execute("UPDATE fbmn_catalog_private__website_chatbot_config SET config='[]'"));
 await db.execute("INSERT INTO fbmn_catalog_private__outsourcing_requests(name,email,product_type,details) VALUES('Khách hàng','khach@example.test','Sổ tay','Gia công theo mẫu')");
 await assert.rejects(db.execute("UPDATE fbmn_catalog_private__outsourcing_requests SET details='ngắn'"));
});
