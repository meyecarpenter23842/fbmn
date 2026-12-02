import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ceoDbMode,createLiveCeoDb,createRehearsalCeoDb,ceoProductionDatabaseMatches} from "../apps/ceo/gateway/lib/ceo-db-transport.mjs";
import {operationById} from "../apps/ceo/gateway/lib/ceo-db-catalog.mjs";
import {createCeoLiveWorker,createCeoRehearsalWorker} from "../backend/admin-api/ceo-db-rehearsal-handler.mjs";
import {assertDatabaseIdentity,configuredDatabase,matchesConfiguredDatabase} from "../backend/shared/database-identity.mjs";
const token="a".repeat(64),origin="https://futurebook-mien-nam-admin-api-staging.fbmn-alibaba240185.workers.dev";
const live={VERCEL_ENV:"production",FBMN_CEO_DB_TRANSPORT:"hyperdrive-vps",FBMN_ADMIN_API_BASE_URL:origin,
 FBMN_CEO_DB_OPS_TOKEN:token,FBMN_CEO_PUSH_DATABASE_URL:"old-neon-retained",RESEND_API_KEY:"provider-allowed"};
const workerEnv={EXPECTED_DB_NAME:"fbmn_live",FBMN_CEO_DB_OPS_TOKEN:token,
 CEO_HYPERDRIVE:{connectionString:"fixture"},CEO_RATE_LIMITER:{limit:async()=>({success:true})}};
test("live VPS is explicit production-only, pins the existing Admin origin, leaves rollback URL unused and rejects rehearsal config",()=>{
 assert.equal(ceoDbMode(live),"hyperdrive-vps");
 assert.equal(ceoDbMode({...live,FBMN_CEO_DB_TRANSPORT:"neon"}),"neon");
 assert.equal(ceoDbMode({...live,FBMN_CEO_DB_TRANSPORT:"maintenance"}),null);
 for(const override of [{VERCEL_ENV:"preview"},{VERCEL_ENV:"development"},
  {FBMN_ADMIN_API_BASE_URL:"https://evil.example"},{FBMN_ADMIN_API_BASE_URL:origin+"/@evil.example"},
  {FBMN_ADMIN_API_BASE_URL:"https://fbmn-admin-http-rehearsal.fbmn-alibaba240185.workers.dev"},
  {FBMN_CEO_DB_OPS_TOKEN:"bad"},{FBMN_CEO_ADMIN_REHEARSAL_TOKEN:"b".repeat(64)},
  {FBMN_CEO_DB_OPS_URL:"https://fbmn-ceo-db-rehearsal.fbmn-alibaba240185.workers.dev"}]){
   assert.equal(ceoDbMode({...live,...override}),null);
   assert.throws(()=>createLiveCeoDb({...live,...override}),/push_not_configured/);
 }
 assert.throws(()=>createRehearsalCeoDb(live),/push_not_configured/);
});
test("live DB client accepts only live envelopes and uses named operations, never falls back to Neon",async()=>{
 const op=operationById("push.earliest");let calls=0;
 const fake=target=>async(url,opts)=>{
  calls++;
  assert.equal(url,origin+"/v1/ceo/db");
  assert.equal(opts.redirect,"error");
  assert.equal(opts.headers.Authorization,"Bearer "+token);
  assert.deepEqual(JSON.parse(opts.body),{operation:op.id,params:[]});
  return Response.json({ok:true,target,operation:op.id,result:{rows:[{since:"2026-12-01T00:00:00.000Z"}],rowCount:1}});
 };
 const db=createLiveCeoDb(live,fake("live"));
 assert.ok((await db.query(op.sql)).rows[0].since instanceof Date);
 await assert.rejects(()=>db.query("BEGIN"),/not_supported/);
 assert.equal(calls,1);
 await assert.rejects(()=>createLiveCeoDb(live,fake("rehearsal")).query(op.sql),/unavailable/);
 await assert.rejects(()=>createLiveCeoDb(live,async()=>new Response(null,{status:503})).query(op.sql),/unavailable/);
});
const request=(auth=token,extra={})=>new Request(origin+"/v1/ceo/db",{method:"POST",headers:{
 "Content-Type":"application/json",Authorization:"Bearer "+auth,...extra},
 body:JSON.stringify({operation:"push.earliest",params:[]})});
function workerFactory(make,dbName,role="fbmn_ceo_push_login",login=role){
 const calls=[];
 const worker=make({createClient:()=>({async connect(){calls.push("connect")},async end(){calls.push("end")},
  async query(sql){
   calls.push(sql);
   if(sql.startsWith("SELECT current_user"))return {rows:[{role,login,db:dbName}]};
   if(sql===operationById("push.earliest").remoteSql)return {rows:[{since:new Date("2026-12-01")}],rowCount:1};
   if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK"||sql.startsWith("SET LOCAL"))return {rows:[],rowCount:null};
   throw Error("unexpected");
  }})});
 return {worker,calls};
}
test("production RPC requires live configuration, server bearer and exact database/role/login before any business statement",async()=>{
 const ok=workerFactory(createCeoLiveWorker,"fbmn_live");
 for(const expected of ["neondb","fbmn_rehearsal","maintenance",undefined]){
  assert.equal((await ok.worker.fetch(request(),{...workerEnv,EXPECTED_DB_NAME:expected})).status,503);
 }
 assert.equal((await ok.worker.fetch(request("b".repeat(64)),workerEnv)).status,401);
 assert.equal((await ok.worker.fetch(request(token,{Origin:"https://fbmn.vn"}),workerEnv)).status,503);
 assert.deepEqual(ok.calls,[]);
 const response=await ok.worker.fetch(request(),workerEnv);
 assert.equal(response.status,200);
 assert.equal((await response.json()).target,"live");
 assert.ok(ok.calls.includes("COMMIT"));
 for(const [db,role,login] of [["fbmn_rehearsal"],["neondb"],["fbmn_live","postgres"],["fbmn_live","fbmn_ceo_push_login","postgres"]]){
  const wrong=workerFactory(createCeoLiveWorker,db,role,login);
  assert.equal((await wrong.worker.fetch(request(),workerEnv)).status,503);
  assert.ok(wrong.calls.includes("ROLLBACK"));
  assert.ok(!wrong.calls.includes(operationById("push.earliest").remoteSql));
 }
 const rehearsal=workerFactory(createCeoRehearsalWorker,"fbmn_live");
 assert.equal((await rehearsal.worker.fetch(request(),workerEnv)).status,503);
 assert.ok(rehearsal.calls.includes("ROLLBACK"));
});
test("shared Admin/Public identity guard rejects wrong DB and login, maintenance and invalid mode before business query",async()=>{
 const role="fbmn_admin_http_staging";
 const mock=(db,login=role)=>({query:async sql=>{
  assert.match(sql,/current_database\(\)/);
  return {rows:[{role_name:role,database_name:db,login_name:login}]};
 }});
 await assertDatabaseIdentity(mock("neondb"),role,"neondb");
 await assertDatabaseIdentity(mock("fbmn_live"),role,"fbmn_live");
 await assert.rejects(()=>assertDatabaseIdentity(mock("fbmn_rehearsal"),role,"fbmn_live"));
 await assert.rejects(()=>assertDatabaseIdentity(mock("neondb"),role,"fbmn_live"));
 await assert.rejects(()=>assertDatabaseIdentity(mock("fbmn_live","postgres"),role,"fbmn_live"));
 for(const bad of [undefined,null,"maintenance","fbmn_rehearsal",""]){
  assert.equal(configuredDatabase(bad),false);
  await assert.rejects(()=>assertDatabaseIdentity({query:()=>assert.fail("must not query")},role,bad));
 }
});
test("cutover implementation remains dormant: checked-in config pins Neon, production route and Owner session reject mixed targets",()=>{
 const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
 for(const app of ["admin-api","public-api"]){
  assert.match(read("backend/"+app+"/wrangler.jsonc"),/"EXPECTED_DB_NAME": "fbmn_live"/);
  assert.match(read("backend/"+app+"/staging-worker.mjs"),/assertDatabaseIdentity\(client,env\.EXPECTED_/);
  assert.match(read("backend/"+app+"/staging-worker.mjs"),/!configuredDatabase\(env\.EXPECTED_DB_NAME,rehearsal\)/);
 }
 const entry=read("backend/admin-api/worker-entry.mjs");
 assert.match(entry,/pathname==="\/v1\/ceo\/db"/);
 assert.match(entry,/EXPECTED_DB_NAME!=="fbmn_live"/);
 assert.match(entry,/assertDatabaseIdentity\(client,env\.EXPECTED_ADMIN_DB_ROLE,env\.EXPECTED_DB_NAME\)/);
 assert.match(read("apps/ceo/gateway/lib/owner-gate.ts"),/mode!=="hyperdrive-rehearsal"&&!ceoProductionDatabaseMatches\(mode,database\)/);
 assert.match(read("backend/admin-api/staging-worker.mjs"),/headers\.set\("X-FBMN-Database-Name",env\.EXPECTED_DB_NAME\)/);
});

test("only explicit rehearsal factories accept rehearsal database; absent names always fail closed",async()=>{
 const role="fbmn_p5_public_login";
 let count=0;
 const client={async query(){count++;return {rows:[{role_name:role,database_name:"fbmn_rehearsal",login_name:role}]}}};
 assert.equal(configuredDatabase(undefined),false);
 assert.equal(configuredDatabase("fbmn_rehearsal"),false);
 assert.equal(configuredDatabase("fbmn_rehearsal",true),true);
 for(const name of [undefined,"neondb","fbmn_live"]){
  assert.equal(configuredDatabase(name,true),false);
  await assert.rejects(()=>assertDatabaseIdentity(client,role,name,true),/configuration/);
 }
 assert.equal(count,0);
 await assertDatabaseIdentity(client,role,"fbmn_rehearsal",true);
 assert.equal(count,1);
 const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
 for(const app of ["admin-api","public-api"]){
  assert.match(read("backend/"+app+"/http-rehearsal-entry.mjs"),/rehearsal:true/);
  assert.doesNotMatch(read("backend/"+app+"/worker-entry.mjs"),/rehearsal:true/);
 }
 assert.match(read("backend/admin-api/worker-entry.mjs"),/scheduled\(_controller,env,ctx\)\{\s*if\(!configuredDatabase\(env\.EXPECTED_DB_NAME\)\)return;/);
 assert.match(read("backend/admin-api/worker-entry.mjs"),/\|\|!configuredDatabase\(env\.EXPECTED_DB_NAME\)\)throw Error/);
});

test("production target attestations reject missing, stale, mismatched, and rehearsal targets",()=>{
 const modes=["neon","hyperdrive-vps","hyperdrive-rehearsal","maintenance",null,undefined];
 const databases=["neondb","fbmn_live","fbmn_rehearsal","maintenance","",null,undefined];
 for(const mode of modes){
  for(const database of databases){
   const expected=(mode==="neon"&&database==="neondb")||(mode==="hyperdrive-vps"&&database==="fbmn_live");
   assert.equal(ceoProductionDatabaseMatches(mode,database),expected,JSON.stringify({mode,database}));
  }
 }
 for(const caller of databases){
  for(const configured of databases){
   assert.equal(matchesConfiguredDatabase(caller,configured),
     caller===configured&&["neondb","fbmn_live"].includes(configured));
  }
 }
});
test("cross-version chatbot and scheduled dispatcher contracts reject legacy callers before side effects",()=>{
 const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
 const admin=read("backend/admin-api/worker-entry.mjs"),pub=read("backend/public-api/staging-worker.mjs");
 assert.match(admin,/async chatForDatabase\(request,visitor,callerDatabase\)/);
 assert.doesNotMatch(admin,/async chat\(/);
 assert.ok(admin.indexOf("if(!matchesConfiguredDatabase(callerDatabase,env.EXPECTED_DB_NAME))")<admin.indexOf("const db=async work=>"));
 assert.match(pub,/typeof env\.CHATBOT_GATEWAY\?\.chatForDatabase!=="function"/);
 assert.match(pub,/env\.CHATBOT_GATEWAY\.chatForDatabase\(data,visitor,env\.EXPECTED_DB_NAME\)/);
 const cron=read("backend/admin-api/ceo-push-cron.mjs");
 assert.match(cron,/method:"POST"/);
 assert.match(cron,/"X-FBMN-Database-Name":database/);
 const dispatch=read("apps/ceo/gateway/app/api/ceo/push/dispatch/route.ts");
 assert.match(dispatch,/export async function POST\(request:Request\)/);
 assert.doesNotMatch(dispatch,/export async function GET/);
 const guard=dispatch.indexOf('if(!ceoProductionDatabaseMatches(ceoDbMode(),request.headers.get("X-FBMN-Database-Name")))return reject(503);');
 assert.ok(guard>dispatch.indexOf('if(!constantSecret(request.headers.get("authorization")'));
 assert.ok(guard<dispatch.indexOf("webpush.setVapidDetails("));
 assert.ok(guard<dispatch.indexOf("return await withPushDb("));
});


test("cutover config uses exactly the verified live Hyperdrives, distinct role bindings, and no retired rehearsal binding",()=>{
 const config=p=>JSON.parse(readFileSync(new URL("../backend/"+p,import.meta.url),"utf8").split("\n").filter(x=>!x.trimStart().startsWith("//")).join("\n"));
 const admin=config("admin-api/wrangler.jsonc"),pub=config("public-api/wrangler.jsonc");
 assert.equal(admin.name,"futurebook-mien-nam-admin-api-staging");
 assert.equal(pub.name,"futurebook-mien-nam-public-api-staging");
 assert.equal(admin.vars.EXPECTED_DB_NAME,"fbmn_live");
 assert.equal(pub.vars.EXPECTED_DB_NAME,"fbmn_live");
 assert.equal(admin.vars.EXPECTED_ADMIN_DB_ROLE,"fbmn_admin_http_staging");
 assert.equal(pub.vars.EXPECTED_DB_ROLE,"fbmn_p5_public_login");
 assert.deepEqual(admin.hyperdrive,[{binding:"ADMIN_HYPERDRIVE",id:"424c1a1470184416821817fc74d742f7"},{binding:"CEO_HYPERDRIVE",id:"ce187373580a4577ad65604dc4aa9bc0"}]);
 assert.deepEqual(pub.hyperdrive,[{binding:"HYPERDRIVE",id:"69bb17ecf6d341e6821c01da6d77fe24"}]);
 assert.equal(admin.preview_urls,false);assert.equal(pub.preview_urls,false);
 assert.equal(admin.workers_dev,true);assert.equal(pub.workers_dev,true);
 assert.ok(admin.ratelimits.some(x=>x.name==="CEO_RATE_LIMITER"&&x.namespace_id==="2026120201"&&x.simple.limit===100&&x.simple.period===60));
 assert.deepEqual(pub.services,[{binding:"CHATBOT_GATEWAY",service:admin.name,entrypoint:"ChatbotGateway"}]);
 assert.deepEqual(admin.triggers,{crons:["*/5 * * * *"]});
 for(const p of ["admin-api/wrangler.http-rehearsal.jsonc","admin-api/wrangler.ceo-rehearsal.jsonc","public-api/wrangler.http-rehearsal.jsonc"]){const retired=config(p);assert.equal(retired.workers_dev,false);assert.equal(retired.preview_urls,false);assert.equal(Object.hasOwn(retired,"hyperdrive"),false);}
 assert.deepEqual(config("admin-api/wrangler.ops-rehearsal.jsonc").hyperdrive,[{binding:"OPS_HYPERDRIVE",id:"c315e8bae94a4869acfbe4f49946b498"}]);
});
