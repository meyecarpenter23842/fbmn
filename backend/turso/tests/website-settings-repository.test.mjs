import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
import {createWebsiteSettingsRepositories} from "../website-settings-repository.mjs";
import {siteMode,tursoSiteSettings} from "../../admin-api/turso-website-settings.mjs";

const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
async function fixture(t){
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 for(const file of ["002-admin-rbac.sql","003-catalogue.sql","004-web-settings.sql"])
  await db.executeMultiple(await readFile(new URL("../migrations/"+file,import.meta.url),"utf8"));
 await db.execute("INSERT INTO fbmn_admin__channels(code,label) VALUES('public_web','Website')");
 const category=(await db.execute("INSERT INTO fbmn_catalog__categories(category_label,category_label_fold_key,category_code) VALUES('Tập','tập','V01') RETURNING id")).rows[0].id;
 await db.execute({sql:"INSERT INTO fbmn_catalog__skus(sku_cong_ty,sku_fold_key,ten_san_pham,category_id) VALUES(?,?,?,?)",args:["0001","0001","Tập học sinh",category]});
 await db.execute("INSERT INTO fbmn_catalog__publications(sku_cong_ty,channel_code,state,approved_by,approved_at,published_at) VALUES('0001','public_web','published','owner','2026-12-01T01:00:00.000000Z','2026-12-01T01:00:00.000000Z')");
 await db.execute("INSERT INTO fbmn_catalog_private__web_home_layout(singleton) VALUES(1)");
 const repo=createWebsiteSettingsRepositories(env,()=>({transaction:mode=>db.transaction(mode),close(){}}));
 return {db,repo,category:"p5-"+category};
}
test("Owner homepage changes are revision-locked, restricted to published SKUs and atomically audited",async t=>{
 const {db,repo,category}=await fixture(t);
 const state=await repo.layout.get();
 assert.equal(state.layout.revision,1);
 assert.deepEqual(state.available.skus.map(s=>s.sku),["0001"]);
 assert.equal(state.available.categories[0].id,category);
 const input={operation:"save",categoryIds:[category],featuredSkus:["0001"],categoryLimit:4,
  productLimit:3,sectionOrder:["products","categories"],revision:1};
 const saved=await repo.layout.save(input,"owner");
 assert.equal(saved.revision,2);
 assert.deepEqual(saved.featuredSkus,["0001"]);
 assert.deepEqual(saved.sectionOrder,["products","categories"]);
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__web_home_layout_audit")).rows[0].n,1n);
 await assert.rejects(repo.layout.save(input,"owner"),/revision_conflict/);
 await assert.rejects(repo.layout.save({...input,revision:2,featuredSkus:["not-published"]},"owner"),/invalid_layout/);
 assert.equal((await db.execute("SELECT revision FROM fbmn_catalog_private__web_home_layout")).rows[0].revision,2n);
 const reset=await repo.layout.save({operation:"reset",revision:2},"owner");
 assert.deepEqual(reset.featuredSkus,[]);
 assert.equal(reset.revision,3);
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__web_home_layout_audit")).rows[0].n,2n);
});
test("Category presentation cannot target unpublished categories; revision and audit stay in one transaction",async t=>{
 const {db,repo,category}=await fixture(t);
 assert.deepEqual((await repo.display.get()).map(x=>[x.categoryId,x.mode,x.revision]),[[category,"family",0]]);
 assert.deepEqual(await repo.display.save({operation:"save",categoryId:category,mode:"sku",revision:0},"owner"),
  {categoryId:category,mode:"sku",revision:1});
 assert.deepEqual((await repo.display.get()).map(x=>x.mode),["sku"]);
 await assert.rejects(repo.display.save({operation:"save",categoryId:category,mode:"family",revision:0},"owner"),/revision_conflict/);
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__web_category_display_audit")).rows[0].n,1n);
 await db.execute("UPDATE fbmn_catalog__publications SET state='hidden' WHERE sku_cong_ty='0001'");
 assert.deepEqual(await repo.display.get(),[]);
 await assert.rejects(repo.display.save({operation:"save",categoryId:category,mode:"family",revision:1},"owner"),/invalid_display/);
 assert.equal((await db.execute("SELECT mode FROM fbmn_catalog_private__web_category_display")).rows[0].mode,"sku");
});
test("Website settings stay Neon by default and unknown flags fail closed",async()=>{
 assert.equal(siteMode({},"FBMN_WEB_HOME_LAYOUT_DB"),"neon");
 assert.equal(siteMode({},"FBMN_WEB_CATEGORY_DISPLAY_DB"),"neon");
 assert.throws(()=>siteMode({FBMN_WEB_HOME_LAYOUT_DB:"invalid"},"FBMN_WEB_HOME_LAYOUT_DB"));
 assert.throws(()=>siteMode({},"unknown"));
 await assert.rejects(tursoSiteSettings({}),/website_settings_unavailable/);
 await assert.rejects(tursoSiteSettings({FBMN_WEB_CATEGORY_DISPLAY_DB:"turso"},()=>{}),/missing_turso_configuration/);
});
