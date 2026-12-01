import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
const ddl=await readFile(new URL("../migrations/005-public-content.sql",import.meta.url),"utf8");
test("public editorial source schema, foreign keys, SKU/price precision and guards",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 await db.executeMultiple(ddl);
 assert.equal((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'fbmn_public__%'")).rows.length,8);
 assert.equal(Number((await db.execute("PRAGMA foreign_keys")).rows[0].foreign_keys),1);
 await db.execute("INSERT INTO fbmn_public__categories(id,slug,name,product_group) VALUES('cat-1','cat-1','Vở','school_notebook')");
 await db.execute("INSERT INTO fbmn_public__products(id,category_id,slug,name,description) VALUES('prod-1','cat-1','prod-1','Tập','Mô tả')");
 await db.execute("INSERT INTO fbmn_public__variants(id,product_id,sku,name,paper_weight_gsm,retail_price_vnd,retail_price_valid_from) VALUES('v-1','prod-1','Ab-001','Vở','60.0000',20000,'2026-12-01')");
 const v=(await db.execute("SELECT sku,paper_weight_gsm,retail_price_vnd FROM fbmn_public__variants")).rows[0];
 assert.equal(v.sku,"Ab-001");assert.equal(v.paper_weight_gsm,"60.0000");assert.equal(v.retail_price_vnd,20000n);
 for(const bad of [
 "INSERT INTO fbmn_public__variants(id,product_id,sku,name) VALUES('v-2','prod-1','ab-001','Other')",
 "INSERT INTO fbmn_public__variants(id,product_id,sku,name) VALUES('v-2','missing','SKU-02','Other')",
 "INSERT INTO fbmn_public__variants(id,product_id,sku,name,paper_weight_gsm) VALUES('v-3','prod-1','SKU-03','Other','1..2')",
 "INSERT INTO fbmn_public__variants(id,product_id,sku,name,retail_price_vnd) VALUES('v-4','prod-1','SKU-04','Other',100)",
 "INSERT INTO fbmn_public__variants(id,product_id,sku,name,units_per_pack,units_per_carton) VALUES('v-5','prod-1','SKU-05','Other',10,5)",
 "INSERT INTO fbmn_public__products(id,category_id,slug,name,description,public_price_mode) VALUES('prod-2','cat-1','prod-2','Other','x','secret')",
 "INSERT INTO fbmn_public__articles(id,slug,title,summary,paragraphs,published_at) VALUES('art-1','art-1','T','S','[1]','2026-12-01T00:00:00Z')",
 "INSERT INTO fbmn_public__media(id,product_id,r2_key,alt,position) VALUES('m-1','prod-1','../secret.png','A',0)"
 ])await assert.rejects(db.execute(bad));
});
