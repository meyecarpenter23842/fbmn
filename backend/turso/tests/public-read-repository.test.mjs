import test from "node:test";
import assert from "node:assert/strict";
import {createClient} from "@libsql/client";
import {PUBLIC_READ_QUERIES} from "../../public-api/read-model.mjs";
import {createTursoReadModel} from "../../public-api/turso-read-model.mjs";
import {publicReadMode,tursoPublicRead} from "../../admin-api/turso-public-read.mjs";
import {createPublicReadRepository,normalizePublicRow,PUBLIC_TURSO_KEYS} from "../public-read-repository.mjs";
import {initializeReviewedSchema} from "../reviewed-business-import.mjs";

const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
const uuid="00000000-0000-4000-8000-000000000000";
const argsByKey={
 p5Media:["",-1,""],p5ImageKey:[uuid],cmsImageKey:[uuid,"desktop"],
 cmsSlideImageKey:[uuid,"desktop",1],catalogueBook:[uuid],
 catalogueAssets:[uuid],catalogueAssetKey:[uuid],cataloguePdf:[uuid,false]
};

test("all approved public query keys execute against the 84-table SQLite schema",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 await initializeReviewedSchema(db);
 const repo=createPublicReadRepository(env,()=>({execute:stmt=>db.execute(stmt),close(){}}));
 assert.deepEqual([...PUBLIC_TURSO_KEYS].sort(),Object.keys(PUBLIC_READ_QUERIES).sort());
 for(const key of PUBLIC_TURSO_KEYS){
  const result=await repo.query(key,argsByKey[key]??[]);
  assert.ok(Array.isArray(result),key);
 }
 await assert.rejects(repo.query("fbmn_admin__principals"),/unapproved_public_query/);
 await assert.rejects(repo.query("p5Media",["0001",0,""]),/invalid_public_args/);
 await assert.rejects(repo.query("cataloguePdf",[uuid,"true"]),/invalid_public_args/);
 await assert.rejects(repo.query("categories",["unapproved"]),/invalid_public_args/);
});
test("SQLite booleans, arrays and CMS slides match PostgreSQL public DTO types",()=>{
 const home=normalizePublicRow("homeLayout",{category_ids:'["p5-uncategorized"]',featured_skus:'["0001"]',section_order:'["categories","products"]'});
 assert.deepEqual(home.category_ids,["p5-uncategorized"]);
 assert.deepEqual(home.featured_skus,["0001"]);
 assert.deepEqual(home.section_order,["categories","products"]);
 const book=normalizePublicRow("catalogueBooks",{id:uuid,has_pages:1n,has_pdf:0n,pdf_download_enabled:1n});
 assert.deepEqual([book.has_pages,book.has_pdf,book.pdf_download_enabled],[true,false,true]);
 const cms=normalizePublicRow("cmsEntries",{has_desktop:1,has_mobile:0,hero_slides:'[{"ordinal":2,"slideNo":2,"enabled":0,"autoplay":0},{"ordinal":1,"slideNo":1,"enabled":1,"autoplay":1}]',paragraphs:'["hello"]'});
 assert.deepEqual(cms.hero_slides.map(s=>s.slideNo),[1,2]);
 assert.equal(cms.hero_slides[0].enabled,true);
 assert.equal(cms.hero_slides[1].autoplay,false);
 assert.equal(cms.has_mobile,false);
 assert.deepEqual(cms.paragraphs,["hello"]);
 const sku=normalizePublicRow("p5Skus",{product_spec:'{"pages":80,"short_description":"Giấy tốt","private_cost":999}'});
 assert.deepEqual(sku.product_spec,{pages:80,short_description:"Giấy tốt"});
 assert.throws(()=>normalizePublicRow("p5Skus",{product_spec:'{"pages":9007199254740993}'}),/invalid_public_product_spec/);
 assert.throws(()=>normalizePublicRow("appDownload",{popup_enabled:2}),/invalid_public_boolean/);
 assert.throws(()=>normalizePublicRow("homeLayout",{category_ids:'{"private":true}'}),/invalid_public_json/);
});
test("public Worker retains no Turso token and uses named fixed-key RPC only",async()=>{
 assert.equal(publicReadMode({}),"neon");
 assert.throws(()=>publicReadMode({FBMN_PUBLIC_READ_DB:"unknown"}),/public_read_unavailable/);
 await assert.rejects(tursoPublicRead({},()=>{}),/public_read_unavailable/);
 assert.throws(()=>createTursoReadModel(null),/public_read_unavailable/);
 const keys=[];
 const model=createTursoReadModel({queryRows:async(key,args)=>{keys.push([key,args]);return []}});
 assert.deepEqual(await model.getPublicContent(),{company:null,articles:[],promotions:[],dealerInformation:null});
 assert.deepEqual(keys.map(x=>x[0]).sort(),["articles","promotions","company","dealer"].sort());
});
