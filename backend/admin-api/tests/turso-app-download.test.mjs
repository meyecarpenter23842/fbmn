import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createClient} from "@libsql/client";
import {createAppDownloadRepository} from "../../turso/app-download-repository.mjs";
import {DEFAULT_APP_DOWNLOAD,validateAppDownload,handleAppDownloadSettings} from "../app-download-service.mjs";
import {appDownloadMode,tursoAppDownload} from "../turso-app-download.mjs";
import {projectPublicAppDownload} from "../../public-api/handler.mjs";

const config={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic-only"};
const ddl=await readFile(new URL("../../turso/migrations/001-app-download.sql",import.meta.url),"utf8");
async function fixture(t,{seed=true}={}){
  const dir=await mkdtemp(join(tmpdir(),"fbmn-sqlite-"));
  const url=pathToFileURL(join(dir,"app.db")).href;
  const db=createClient({url});
  t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
  await db.executeMultiple(ddl);
  if(seed)await db.execute("INSERT INTO fbmn_catalog_private__web_app_download_settings(singleton) VALUES(1)");
  const repo=createAppDownloadRepository(config,()=>createClient({url}),validateAppDownload);
  return {db,repo};
}
const request=(body)=>new Request("https://test.example/v1/admin/website/app-download",{
  method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
const raw=()=>({...DEFAULT_APP_DOWNLOAD});
const actor={role:"owner",subject:"synthetic-owner"};
test("libSQL real SQLite database preserves settings, revision, audit, public shape",async t=>{
  const {db,repo}=await fixture(t);
  assert.deepEqual(await repo.get(),raw());
  const r=await handleAppDownloadSettings({request:request({operation:"save",...raw(),popupEnabled:false}),actor,
    repository:async()=>repo,db:()=>{throw Error("Neon must not be used");}});
  assert.equal(r.status,200);
  const after=(await r.json()).data.settings;
  assert.equal(after.popupEnabled,false);assert.equal(after.revision,2);
  const rows=(await db.execute("SELECT actor_subject,operation,before_data,after_data FROM fbmn_catalog_private__web_app_download_settings_audit")).rows;
  assert.equal(rows.length,1);assert.equal(rows[0].actor_subject,actor.subject);
  assert.equal(JSON.parse(rows[0].before_data).revision,1);
  assert.deepEqual(JSON.parse(rows[0].after_data),after);
  assert.deepEqual(projectPublicAppDownload(await repo.get()),after);
  assert.equal((await handleAppDownloadSettings({request:request({operation:"save",...raw()}),actor,repository:async()=>repo})).status,409);
  assert.equal(Number((await db.execute("SELECT count(*) AS n FROM fbmn_catalog_private__web_app_download_settings_audit")).rows[0].n),1);
});
test("libSQL audit failure rolls back settings mutation",async t=>{
  const {db,repo}=await fixture(t);
  await db.execute("CREATE TRIGGER fail_audit BEFORE INSERT ON fbmn_catalog_private__web_app_download_settings_audit BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
  const r=await handleAppDownloadSettings({request:request({operation:"save",...raw(),popupEnabled:false}),actor,repository:async()=>repo});
  assert.equal(r.status,503);
  assert.deepEqual(await repo.get(),raw());
});
test("empty schema never invents source settings; denied users never open repository",async t=>{
  const {repo}=await fixture(t,{seed:false});
  await assert.rejects(repo.get(),/config_unavailable/);
  let calls=0;
  const r=await handleAppDownloadSettings({request:request({operation:"save",...raw()}),actor:{role:"viewer",subject:"x"},repository:async()=>{calls++;return repo;}});
  assert.equal(r.status,403);assert.equal(calls,0);
});
test("runtime mode defaults to Neon; wrong Turso target, missing token and disabled RPC fail closed",async()=>{
  assert.equal(appDownloadMode({}),"neon");
  assert.throws(()=>appDownloadMode({FBMN_APP_DOWNLOAD_DB:"other"}));
  await assert.rejects(tursoAppDownload(config,()=>{throw Error("must not connect");}),/config_unavailable/);
  await assert.rejects(tursoAppDownload({...config,FBMN_APP_DOWNLOAD_DB:"turso",TURSO_DATABASE_URL:"libsql://wrong.turso.io"},()=>{}),/unexpected_turso_target/);
  await assert.rejects(tursoAppDownload({...config,FBMN_APP_DOWNLOAD_DB:"turso",TURSO_AUTH_TOKEN:""},()=>{}),/missing_turso_configuration/);
});
test("SQLite schema enforces singleton, bool, bounds and JSON audit constraints",async t=>{
  const {db}=await fixture(t);
  for(const sql of [
    "INSERT INTO fbmn_catalog_private__web_app_download_settings(singleton) VALUES(0)",
    "UPDATE fbmn_catalog_private__web_app_download_settings SET popup_enabled=2",
    "UPDATE fbmn_catalog_private__web_app_download_settings SET first_delay_ms=499",
    "UPDATE fbmn_catalog_private__web_app_download_settings SET ios_url='https://evil.example'",
    "INSERT INTO fbmn_catalog_private__web_app_download_settings_audit(revision,actor_subject,operation,before_data,after_data) VALUES(1,'x','save','bad','{}')"
  ])await assert.rejects(db.execute(sql));
});
