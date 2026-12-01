import test from "node:test";
import assert from "node:assert/strict";
import {createClient} from "@libsql/client";
import {readFile} from "node:fs/promises";
const read=name=>readFile(new URL("../migrations/"+name,import.meta.url),"utf8");
const [rbac,catalog,web]=await Promise.all(["002-admin-rbac.sql","003-catalogue.sql","004-web-settings.sql"].map(read));
async function fixture(t){
 const db=createClient({url:"file::memory:"});
 t.after(()=>db.close());
 await db.executeMultiple(rbac);
 await db.executeMultiple(catalog);
 await db.executeMultiple(web);
 await db.execute("INSERT INTO fbmn_admin__channels VALUES('public_web','Website')");
 return db;
}
test("reviewed catalogue and web settings contain exactly 15 tables and no seed rows",async t=>{
 const db=await fixture(t);
 const names=(await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'fbmn_catalog%'")).rows;
 assert.equal(names.length,15);
 for(const {name} of names)assert.equal(Number((await db.execute("SELECT count(*) AS n FROM "+name)).rows[0].n),0);
});
test("SKU text, UUID defaults, Unicode-derived uniqueness, publication checks and exact decimal confidence",async t=>{
 const db=await fixture(t);
 const c=(await db.execute("INSERT INTO fbmn_catalog__categories(category_label,category_label_fold_key,category_code) VALUES('VỞ','vở','V01') RETURNING id")).rows[0];
 assert.match(c.id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 await assert.rejects(db.execute("INSERT INTO fbmn_catalog__categories(category_label,category_label_fold_key,category_code) VALUES('vở','vở','V02')"));
 await db.execute({sql:"INSERT INTO fbmn_catalog__skus(sku_cong_ty,sku_fold_key,ten_san_pham,category_id) VALUES(?,?,?,?)",args:["0001","0001","Synthetic",c.id]});
 await db.execute("INSERT INTO fbmn_catalog__skus(sku_cong_ty,sku_fold_key,ten_san_pham) VALUES('đ01','Đ01','Synthetic')");
 await assert.rejects(db.execute("INSERT INTO fbmn_catalog__skus(sku_cong_ty,sku_fold_key,ten_san_pham) VALUES('Đ01','Đ01','Duplicate')"));
 assert.equal((await db.execute("SELECT sku_cong_ty FROM fbmn_catalog__skus WHERE sku_cong_ty='0001'")).rows[0].sku_cong_ty,"0001");
 await assert.rejects(db.execute("INSERT INTO fbmn_catalog__publications(sku_cong_ty,channel_code,state) VALUES('0001','public_web','published')"));
 const a=(await db.execute("INSERT INTO fbmn_catalog__media_assets(source_filename) VALUES('synthetic.webp') RETURNING id")).rows[0].id;
 await db.execute({sql:"INSERT INTO fbmn_catalog__sku_media(sku_cong_ty,asset_id,match_method,confidence) VALUES(?,?,?,?)",args:["0001",a,"manual","0.9999"]});
 assert.equal((await db.execute("SELECT confidence FROM fbmn_catalog__sku_media")).rows[0].confidence,"0.9999");
 await assert.rejects(db.execute("UPDATE fbmn_catalog__sku_media SET confidence='1.0001'"));
 await assert.rejects(db.execute("UPDATE fbmn_catalog__sku_media SET confidence='0.99999'"));
});
test("website arrays, SEO checks, category mode and audit JSON constraints",async t=>{
 const db=await fixture(t);
 await db.execute("INSERT INTO fbmn_catalog_private__web_home_layout(singleton) VALUES(1)");
 assert.equal((await db.execute("SELECT section_order FROM fbmn_catalog_private__web_home_layout")).rows[0].section_order,'["categories","products"]');
 for(const sql of [
 "UPDATE fbmn_catalog_private__web_home_layout SET section_order='[\"products\",\"products\"]'",
 "UPDATE fbmn_catalog_private__web_home_layout SET category_ids='[123]'",
 "UPDATE fbmn_catalog_private__web_home_layout SET product_limit=13",
 "INSERT INTO fbmn_catalog_private__web_category_display(category_id,mode,updated_by) VALUES('p5-uncategorized','other','x')",
 "INSERT INTO fbmn_catalog_private__web_seo_settings(kind,slug,seo_title,updated_by) VALUES('product','sku-1','<bad>','x')",
 "INSERT INTO fbmn_catalog_private__web_seo_settings(kind,slug,updated_by) VALUES('product','Bad','x')",
 "INSERT INTO fbmn_catalog_private__web_seo_settings_audit(kind,slug,actor_subject,revision,after_data) VALUES('product','sku-1','x',1,'not json')"
 ])await assert.rejects(db.execute(sql));
 await db.execute("UPDATE fbmn_catalog_private__web_home_layout SET featured_skus='[\"0001\"]',section_order='[\"products\",\"categories\"]'");
 await db.execute("INSERT INTO fbmn_catalog_private__web_seo_settings(kind,slug,og_image_path,updated_by) VALUES('product','sku-1','/api/catalogue-image/12345678-1234-1234-1234-123456789abc','x')");
});
