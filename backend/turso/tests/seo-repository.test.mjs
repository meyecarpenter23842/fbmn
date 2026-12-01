import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createClient} from "@libsql/client";
import {createSeoRepository} from "../seo-repository.mjs";
import {handleSeoSettings} from "../../admin-api/seo-service.mjs";
import {seoMode,tursoSeo} from "../../admin-api/turso-seo.mjs";
import {createReadModel} from "../../public-api/read-model.mjs";
const ddl=await readFile(new URL("../migrations/004-web-settings.sql",import.meta.url),"utf8");
const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
const base={operation:"save",kind:"article",slug:"published",mode:"custom",title:"Title",description:"Description",ogImagePath:null,revision:0};
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),"fbmn-seo-")),url=pathToFileURL(join(dir,"db.sqlite")).href;
 const db=createClient({url});
 t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
 await db.executeMultiple(ddl);
 const repo=createSeoRepository(env,()=>createClient({url}));
 const forbiddenDb=()=>{throw Error("Neon fallback attempted");};
 const api=(method,payload,actor={role:"owner",subject:"synthetic-owner"})=>handleSeoSettings({request:new Request("https://test/v1/admin/website/seo",{method,...(payload?{headers:{"content-type":"application/json"},body:JSON.stringify(payload)}:{})}),actor,db:forbiddenDb,repository:()=>repo});
 return {db,repo,api};
}
test("SEO contract, optimistic revision, audit rollback, permission and no fallback",async t=>{
 const {db,api}=await fixture(t);
 assert.equal((await api("POST",base,{role:"viewer",subject:"viewer"})).status,403);
 const first=await api("POST",base);assert.equal(first.status,200);
 assert.equal((await first.json()).data.item.revision,1);
 const get=await api("GET");assert.equal(get.status,200);
 const list=(await get.json()).data;assert.equal(list.items.length,1);assert.equal(list.items[0].title,"Title");
 assert.equal(Object.hasOwn(list.items[0],"updated_by"),false);
 assert.equal((await api("POST",base)).status,409);
 assert.equal((await api("POST",{...base,title:"Updated",revision:1})).status,200);
 assert.equal(Number((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__web_seo_settings_audit")).rows[0].n),2);
 await db.execute("CREATE TRIGGER fail_audit BEFORE INSERT ON fbmn_catalog_private__web_seo_settings_audit BEGIN SELECT RAISE(ABORT,'synthetic'); END");
 assert.equal((await api("POST",{...base,title:"Fail",revision:2})).status,503);
 assert.equal((await (await api("GET")).json()).data.items[0].title,"Updated");
});
test("Turso projection cannot bypass published article filter or return audit/actor data",async t=>{
 const {repo,api}=await fixture(t);
 await api("POST",base);await api("POST",{...base,slug:"draft"});
 const projected=await repo.publicProjection();assert.equal(projected.length,2);
 assert.deepEqual(Object.keys(projected[0]).sort(),["description","image","kind","mode","slug","title"]);
 const model=createReadModel(()=>{throw Error("Unexpected Neon SEO read");});
 model.getPublicCatalog=async()=>({products:[],categories:[]});
 model.getPublicContent=async()=>({articles:[{slug:"published"}],promotions:[]});
 assert.deepEqual(await model.getPublicSeoSettings({loadSeoRows:()=>repo.publicProjection()}),[{kind:"article",slug:"published",mode:"custom",title:"Title",description:"Description",image:null}]);
 await assert.rejects(model.getPublicSeoSettings({loadSeoRows:()=>({})}));
});
test("mode is Neon by default and invalid or absent target fails closed",async()=>{
 assert.equal(seoMode({}),"neon");
 assert.throws(()=>seoMode({FBMN_WEB_SEO_DB:"invalid"}));
 await assert.rejects(tursoSeo({},()=>{throw Error("unexpected");}));
 await assert.rejects(tursoSeo({FBMN_WEB_SEO_DB:"turso"},()=>{throw Error("unexpected");}));
});
