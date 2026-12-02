import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {CEO_DB_OPERATIONS,operationById,operationBySql,validOperationParams,serializeOperationResult} from "../apps/ceo/gateway/lib/ceo-db-catalog.mjs";
import {ceoDbMode,createRehearsalCeoDb,rehearsalCeoSessionRequest} from "../apps/ceo/gateway/lib/ceo-db-transport.mjs";
import {CEO_ALERTS_SNAPSHOT_SQL,formatAlertsSnapshot} from "../apps/ceo/gateway/lib/ceo-alerts-snapshot.mjs";
import {createCeoRehearsalWorker} from "../backend/admin-api/ceo-db-rehearsal-handler.mjs";
const token="a".repeat(64);
const env={VERCEL_ENV:"preview",FBMN_CEO_DB_TRANSPORT:"hyperdrive-rehearsal",
 FBMN_ADMIN_API_BASE_URL:"https://fbmn-admin-http-rehearsal.example.workers.dev",FBMN_CEO_ADMIN_REHEARSAL_TOKEN:"b".repeat(64),
 FBMN_CEO_DB_OPS_URL:"https://fbmn-ceo-db-rehearsal.example.workers.dev",FBMN_CEO_DB_OPS_TOKEN:token};
const workerEnv={FBMN_CEO_DB_OPS_TOKEN:token,CEO_HYPERDRIVE:{connectionString:"fixture"},CEO_RATE_LIMITER:{limit:async()=>({success:true})}};
test("CEO rehearsal mode is explicit, isolated from production and provider mutations; legacy default stays Neon",()=>{
 assert.equal(ceoDbMode({}),"neon");
 assert.equal(ceoDbMode(env),"hyperdrive-rehearsal");
 for(const overrides of [{VERCEL_ENV:"production"},{FBMN_ADMIN_API_BASE_URL:"https://futurebook-mien-nam-admin-api-staging.example.workers.dev"},
   {FBMN_CEO_DB_OPS_URL:"https://evil.example"},{FBMN_CEO_DB_OPS_TOKEN:"bad"},{FBMN_CEO_ADMIN_REHEARSAL_TOKEN:"bad"},{FBMN_CEO_ADMIN_REHEARSAL_TOKEN:token},{FBMN_ADMIN_API_BASE_URL:"https://fbmn-admin-http-rehearsal.other.workers.dev"},{FBMN_CEO_PUSH_DATABASE_URL:"fixture"},{FBMN_NEON_API_KEY:"fixture"},{CRON_SECRET:"fixture"},
   {FBMN_CEO_ADS_MUTATIONS_ENABLED:"1"},{RESEND_API_KEY:"fixture"},{FBMN_CEO_DB_TRANSPORT:"bad"}])
  assert.equal(ceoDbMode({...env,...overrides}),null);
});
test("catalog exposes exactly 50 named operations and denies arbitrary SQL, malformed params and transactions",()=>{
 assert.equal(CEO_DB_OPERATIONS.length,50);
 for(const id of CEO_DB_OPERATIONS){
  const op=operationById(id);assert.equal(operationBySql(op.sql),op);
  assert.match(op.remoteSql,/fbmn_/);assert.doesNotMatch(op.remoteSql,/neon_auth|pg_catalog|pg_advisory|;/);
  assert.equal(validOperationParams(op,Array(op.params).fill("value")),true);
  assert.equal(validOperationParams(op,Array(op.params+1).fill("value")),false);
 }
 for(const sql of ["SELECT 1","BEGIN","ROLLBACK","SELECT * FROM neon_auth.user","SELECT pg_advisory_xact_lock(hashtext($1))"])
  assert.equal(operationBySql(sql),undefined);
 assert.equal(validOperationParams(operationById("gsc.grant.read"),[{sql:"bad"}]),false);
});
test("CEO DB adapter sends names not SQL, preserves timestamps and refuses fallback or transaction RPC",async()=>{
 const op=operationById("push.earliest");
 const db=createRehearsalCeoDb(env,async(url,opts)=>{
  assert.equal(url,env.FBMN_CEO_DB_OPS_URL+"/v1/ceo/db");
  assert.equal(opts.redirect,"error");assert.equal(opts.headers.Authorization,"Bearer "+token);
  assert.deepEqual(JSON.parse(opts.body),{operation:"push.earliest",params:[]});
  return Response.json({ok:true,target:"rehearsal",operation:"push.earliest",result:{rows:[{since:"2026-12-01T00:00:00.000Z"}],rowCount:1}});
 });
 assert.ok((await db.query(op.sql)).rows[0].since instanceof Date);
 await assert.rejects(()=>db.query("BEGIN"),/not_supported/);
 const failed=createRehearsalCeoDb(env,async()=>new Response("error",{status:503}));
 await assert.rejects(()=>failed.query(op.sql),/ceo_db_unavailable/);
});
function mockWorker(identity={role:"fbmn_ceo_push_login",login:"fbmn_ceo_push_login",db:"fbmn_rehearsal"}){
 const calls=[];
 const worker=createCeoRehearsalWorker({createClient:()=>({
  async connect(){calls.push("connect");},
  async end(){calls.push("end");},
  async query(sql,args){calls.push(sql);
   if(sql.startsWith("SELECT current_user"))return {rows:[identity]};
   if(sql===operationById("push.earliest").remoteSql)return {rows:[{since:new Date("2026-12-01T00:00:00Z"),extra:"never"}],rowCount:1};
   if(sql===operationById("gsc.grant.save").remoteSql){assert.deepEqual(args,["fixture","encrypted"]);return {rows:[],rowCount:1};}
   if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK"||sql.startsWith("SET LOCAL"))return {rows:[],rowCount:null};
   throw Error("unexpected query");
  }
 })});return {worker,calls};
}
const req=(body,auth=token)=>new Request(env.FBMN_CEO_DB_OPS_URL+"/v1/ceo/db",{method:"POST",
 headers:{"Content-Type":"application/json",Authorization:"Bearer "+auth},body:JSON.stringify(body)});
test("worker rejects arbitrary SQL and missing/incorrect identity before business query; rolls back on mismatch",async()=>{
 const {worker,calls}=mockWorker();
 for(const [body,auth,expected] of [
  [{sql:"SELECT * FROM neon_auth.user",params:[]},token,400],
  [{operation:"push.earliest",params:[],sql:"SELECT 1"},token,400],
  [{operation:"push.earliest",params:["bad"]},token,400],
  [{operation:"push.earliest",params:[]},"b".repeat(64),401]
 ])assert.equal((await worker.fetch(req(body,auth),workerEnv)).status,expected);
 assert.equal(calls.length,0);
 const wrong=mockWorker({role:"neondb_owner",login:"neondb_owner",db:"neondb"});
 assert.equal((await wrong.worker.fetch(req({operation:"push.earliest",params:[]}),workerEnv)).status,503);
 assert.ok(wrong.calls.includes("ROLLBACK"));assert.ok(!wrong.calls.includes(operationById("push.earliest").remoteSql));
});
test("worker preserves reviewed projections and atomic individual writes on rehearsal only",async()=>{
 const {worker,calls}=mockWorker();
 const r=await worker.fetch(req({operation:"push.earliest",params:[]}),workerEnv);
 assert.equal(r.status,200);
 assert.deepEqual((await r.json()).result,{rows:[{since:"2026-12-01T00:00:00.000Z"}],rowCount:1});
 const w=await worker.fetch(req({operation:"gsc.grant.save",params:["fixture","encrypted"]}),workerEnv);
 assert.equal(w.status,200);assert.deepEqual((await w.json()).result,{rows:[],rowCount:1});
 assert.equal(calls.filter(x=>x==="COMMIT").length,2);
 assert.equal(calls.filter(x=>x==="end").length,2);
 assert.throws(()=>serializeOperationResult(operationById("gsc.grant.save"),{rows:[{secret:"x"}],rowCount:1}));
});
test("all current CEO server database call sites are accounted for; no new raw-SQL route unnoticed",()=>{
 const root=fileURLToPath(new URL("../apps/ceo/gateway/",import.meta.url));
 const expected={"lib/ceo-ads-store.ts":18,"lib/ceo-gsc-store.ts":4,"lib/ceo-mail-index.ts":5,"app/api/ceo/[section]/route.ts":1,"app/api/ceo/reads/route.ts":2,"app/api/ceo/push/subscription/route.ts":2,"app/api/ceo/push/test/route.ts":1,"app/api/ceo/mail/webhook/route.ts":1,"app/api/ceo/alerts/route.ts":6,"app/api/ceo/push/dispatch/route.ts":12};
 function walk(dir){return readdirSync(join(root,dir),{withFileTypes:true}).flatMap(e=>
  e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)]);}
 const actual={};
 for(const path of [...walk("lib"),...walk("app")].filter(p=>p.endsWith(".ts"))){
  const c=readFileSync(join(root,path),"utf8");
  const count=(c.match(/\bdb\.query\b/g)||[]).length;
  if(count)actual[path.replaceAll("\\","/")]=count;
  if(!path.endsWith("ceo-ads-store.ts"))assert.doesNotMatch(c,/withAdsApprovalLock/);
 }
 assert.deepEqual(actual,expected);
});

test("CEO gate targets only the same-account protected rehearsal Admin endpoint with real JWT and separate token",()=>{
 assert.deepEqual(rehearsalCeoSessionRequest("a.b.c",env),{url:env.FBMN_ADMIN_API_BASE_URL+"/v1/admin/ceo-session",timeoutMs:20_000,headers:{Authorization:"Bearer a.b.c",Accept:"application/json","X-FBMN-Rehearsal-Token":"b".repeat(64)}});
 for(const invalid of [{VERCEL_ENV:"production"},{FBMN_CEO_DB_TRANSPORT:"neon"},{FBMN_ADMIN_API_BASE_URL:"https://fbmn-admin-http-rehearsal.other.workers.dev"},{FBMN_CEO_ADMIN_REHEARSAL_TOKEN:""},{FBMN_CEO_ADMIN_REHEARSAL_TOKEN:token}]){
  assert.equal(rehearsalCeoSessionRequest("a.b.c",{...env,...invalid}),null);
 }
 assert.equal(rehearsalCeoSessionRequest("invalid",env),null);
 const gate=readFileSync(new URL("../apps/ceo/gateway/lib/owner-gate.ts",import.meta.url),"utf8");
 assert.match(gate,/rehearsalCeoSessionRequest\(jwt\)/);
 assert.match(gate,/AbortSignal\.timeout\(rehearsal\?\.timeoutMs\?\?\(mode==="hyperdrive-vps"\?20_000:4500\)\)/);
 assert.match(gate,/data\.route!=="\/v1\/admin\/ceo-session"/);
 assert.match(gate,/canAccessCeo\(role,permissions,scope\)/);
});

test("rehearsal rejects inherited provider credentials and endpoints before Owner session or DB access",()=>{
 for(const key of ["FBMN_CEO_POSTHOG_PERSONAL_API_KEY","FBMN_CEO_PUBLIC_API_BASE_URL","FBMN_CEO_ADS_LEGACY_DEVELOPER_TOKEN","FBMN_CEO_ADS_OAUTH_CLIENT_ID","FBMN_CEO_ADS_OAUTH_ENCRYPTION_KEY","FBMN_CEO_GSC_OAUTH_CLIENT_ID","FBMN_CEO_GSC_OAUTH_ENCRYPTION_KEY","FBMN_CEO_GSC_SITE_URL","FBMN_CEO_VAPID_PUBLIC_KEY"]){
  const contaminated={...env,[key]:"fixture"};
  assert.equal(ceoDbMode(contaminated),null,key);
  assert.equal(rehearsalCeoSessionRequest("a.b.c",contaminated),null,key);
  assert.throws(()=>createRehearsalCeoDb(contaminated),/push_not_configured/);
  assert.equal(ceoDbMode({...contaminated,FBMN_CEO_DB_TRANSPORT:"neon"}),"neon");
 }
});

test("rehearsal alert snapshot uses one fixed RPC and preserves full counts and bounded IDs",async()=>{
 const row={chat_count:"205",chat_ids:Array.from({length:200},(_,i)=>"chat-"+i),
  mail_count:"1",mail_ids:["mail-1"],contact:"2",outsourcing:"3",delayed_push:"4"};
 const op=operationById("alerts.snapshot");
 assert.equal(operationBySql(CEO_ALERTS_SNAPSHOT_SQL),op);
 assert.equal(op.params,1);assert.equal((op.remoteSql.match(/LIMIT 200/g)||[]).length,2);
 assert.match(op.remoteSql,/count\(\*\) OVER\(\)/);
 let calls=0;
 const db=createRehearsalCeoDb(env,async(_url,opts)=>{
  calls++;
  assert.deepEqual(JSON.parse(opts.body),{operation:"alerts.snapshot",params:["owner-fixture"]});
  return Response.json({ok:true,target:"rehearsal",operation:"alerts.snapshot",result:serializeOperationResult(op,{rows:[{...row,private:"never"}],rowCount:1})});
 });
 const result=await db.query(CEO_ALERTS_SNAPSHOT_SQL,["owner-fixture"]);
 assert.equal(calls,1);assert.equal(result.rows[0].private,undefined);
 assert.deepEqual(formatAlertsSnapshot(result.rows[0]),{
  chat:{count:205,ids:row.chat_ids},mail:{count:1,ids:["mail-1"]},contact:2,outsourcing:3,delayedPush:4,total:211});
 assert.deepEqual(formatAlertsSnapshot({chat_count:"0",chat_ids:[],mail_count:"0",mail_ids:[],contact:"0",outsourcing:"0",delayed_push:"0"}),
  {chat:{count:0,ids:[]},mail:{count:0,ids:[]},contact:0,outsourcing:0,delayedPush:0,total:0});
 for(const patch of [{chat_count:"NaN"},{chat_count:"199"},{chat_ids:[]},{mail_ids:[null]},{contact:"-1"},{delayed_push:"9007199254740992"}])
  assert.throws(()=>formatAlertsSnapshot({...row,...patch}));
 const route=readFileSync(new URL("../apps/ceo/gateway/app/api/ceo/alerts/route.ts",import.meta.url),"utf8");
 assert.ok(route.indexOf('if(ceoDbMode()==="hyperdrive-rehearsal"||ceoDbMode()==="hyperdrive-vps")')<route.indexOf("await refreshMailIndexIfDue()"));
 assert.match(route,/if\(ceoDbMode\(\)==="hyperdrive-vps"\)await refreshMailIndexIfDue/);
 assert.match(route,/db\.query\(CEO_ALERTS_SNAPSHOT_SQL,\[owner\.subject\]\)/);
});
test("snapshot Worker makes a single business query after identity guard and projects only reviewed fields",async()=>{
 const op=operationById("alerts.snapshot");
 const row={chat_count:"0",chat_ids:[],mail_count:"0",mail_ids:[],contact:"0",outsourcing:"0",delayed_push:"0"};
 const calls=[];
 const worker=createCeoRehearsalWorker({createClient:()=>({
  async connect(){calls.push("connect");},async end(){calls.push("end");},
  async query(sql,args){
   calls.push(sql);
   if(sql.startsWith("SELECT current_user"))return {rows:[{role:"fbmn_ceo_push_login",login:"fbmn_ceo_push_login",db:"fbmn_rehearsal"}]};
   if(sql===op.remoteSql){assert.deepEqual(args,["owner-fixture"]);return {rows:[{...row,extra:"never"}],rowCount:1};}
   if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK"||sql.startsWith("SET LOCAL"))return {rows:[],rowCount:null};
   throw Error("Unexpected query");
  }
 })});
 const response=await worker.fetch(req({operation:op.id,params:["owner-fixture"]}),workerEnv);
 assert.equal(response.status,200);
 assert.deepEqual((await response.json()).result,{rows:[row],rowCount:1});
 assert.equal(calls.filter(x=>x===op.remoteSql).length,1);
 assert.ok(calls.findIndex(x=>x.startsWith("SELECT current_user"))<calls.indexOf(op.remoteSql));
 assert.ok(calls.includes("COMMIT"));
});
