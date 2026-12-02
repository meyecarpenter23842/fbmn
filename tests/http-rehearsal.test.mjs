import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRehearsalHttpWorker} from "../backend/rehearsal/http-smoke.mjs";
const token="ab".repeat(32);
function fixture(target,{identity,sql="SELECT test",status=200,noDb=false,body}={}){
 const calls=[];let captured;
 const role=target==="admin"?"fbmn_admin_http_staging":"fbmn_p5_public_login";
 const worker=createRehearsalHttpWorker({target,createClient:()=>({
  async connect(){calls.push("connect");},async end(){calls.push("end");},
  async query(q){calls.push(q);return {rows:q.startsWith("SELECT current_database()")?[identity??{db:"fbmn_rehearsal",role,login:role}]:[]};}
 }),createApplication:createDbClient=>({async fetch(req,env){
  captured={env,headers:req.headers,path:new URL(req.url).pathname};
  if(!noDb){const c=createDbClient({});try{await c.connect();await c.query(sql);}finally{await c.end();}}
  return new Response(JSON.stringify(body??{data:{role:"owner",channels:["x","y","z"],permissions:["x"],adminAccess:true,secret:"NEVER_EMIT"}}),{status});
 }})});
 const env={FBMN_REHEARSAL_HTTP_TOKEN:token,ADMIN_MEDIA_R2:"forbidden",CHATBOT_GATEWAY:"forbidden",
  DIALOGFLOW_SERVICE_ACCOUNT_JSON:"forbidden",DL6_PROXY_SECRET:"forbidden"};
 return {calls,worker,env,captured:()=>captured,run:(path="/v1/admin/session",options={})=>
  worker.fetch(new Request("https://test.invalid"+path,{...options,headers:{"X-FBMN-Rehearsal-Token":token,...options.headers}}),env)};
}
test("rehearsal gate denies unknown paths, mutations, queries, missing/wrong secret and browser origins before DB",async()=>{
 const f=fixture("admin");
 for(const [path,opts,code] of [
  ["/v1/admin/users",{method:"PATCH"},404],["/v1/admin/session?x=1",{},404],
  ["/v1/admin/website/chatbot-config",{},404],["/v1/admin/session",{headers:{"X-FBMN-Rehearsal-Token":""}},401],
  ["/v1/admin/session",{headers:{"X-FBMN-Rehearsal-Token":"cd".repeat(32)}},401],
  ["/v1/admin/session",{headers:{Origin:"https://admin.fbmn.vn"}},403]
 ])assert.equal((await f.run(path,opts)).status,code);
 assert.deepEqual(f.calls,[]);
});
test("Admin uses real-app adapter, exact DB identity, rollback, aggregate response and scrubbed env",async()=>{
 const f=fixture("admin",{sql:"INSERT INTO fbmn_admin.audit_events (auth_subject, action, outcome) VALUES ($1, $2, $3)"});
 const response=await f.run("/v1/admin/session",{headers:{Authorization:"Bearer test"}});
 assert.equal(response.status,200);assert.equal(response.headers.get("Cache-Control"),"private, no-store");
 assert.deepEqual((await response.json()).summary,{role:"owner",channels:3,permissions:1,adminAccess:true});
 assert.ok(f.calls.includes("BEGIN"));assert.equal(f.calls.at(-2),"ROLLBACK");assert.equal(f.calls.at(-1),"end");
 assert.equal(f.captured().headers.get("Authorization"),"Bearer test");
 assert.equal(f.captured().env.EXPECTED_DB_NAME,"fbmn_rehearsal");
 assert.equal(f.captured().headers.has("X-FBMN-Rehearsal-Token"),false);
 for(const key of ["ADMIN_MEDIA_R2","CHATBOT_GATEWAY","DIALOGFLOW_SERVICE_ACCOUNT_JSON","DL6_PROXY_SECRET","FBMN_REHEARSAL_HTTP_TOKEN"])
  assert.equal(Object.hasOwn(f.captured().env,key),false);
});
test("Admin staff list returns count only",async()=>{
 const f=fixture("admin",{body:{data:{users:[{email:"private@example.invalid",name:"private"}]}}});
 const r=await f.run("/v1/admin/users");assert.equal(r.status,200);
 assert.deepEqual((await r.json()).summary,{staff:1});
});
test("wrong DB, login, role, forbidden SQL or no actual verified connection cannot report success",async()=>{
 for(const opts of [
  {identity:{db:"neondb",role:"fbmn_admin_http_staging",login:"fbmn_admin_http_staging"}},
  {identity:{db:"fbmn_rehearsal",role:"postgres",login:"fbmn_admin_http_staging"}},
  {identity:{db:"fbmn_rehearsal",role:"fbmn_admin_http_staging",login:"postgres"}},
  {sql:"UPDATE fbmn_admin.principals SET enabled=false"},{noDb:true}
 ]){
  const f=fixture("admin",opts);
  assert.equal((await f.run()).status,503);
  assert.equal(f.calls.includes("UPDATE fbmn_admin.principals SET enabled=false"),false);
 }
});
test("Public smoke reads only approved routes in read-only transaction and returns no SKU or price values",async()=>{
 const f=fixture("public",{body:{data:{categories:[{}],products:[{variants:[{sku:"001",price:{kind:"retail",currency:"VND",amountVnd:1000}}]}]},pagination:{total:1}}});
 const r=await f.run("/v1/public/catalog");assert.equal(r.status,200);
 assert.deepEqual((await r.json()).summary,{categories:1,products:1,total:1,variants:1,skuStrings:true,retailOnly:true});
 assert.equal(f.captured().env.EXPECTED_DB_NAME,"fbmn_rehearsal");
 assert.ok(f.calls.includes("BEGIN READ ONLY"));assert.equal(f.calls.at(-2),"ROLLBACK");
 assert.equal((await f.run("/v1/public/contact-requests",{method:"POST"})).status,404);
 const bad=fixture("public",{body:{data:{categories:[{}],products:[{variants:[{sku:"001",price:{kind:"net",currency:"VND",amountVnd:1}}]}]},pagination:{total:1}}});
 assert.equal((await bad.run("/v1/public/catalog")).status,503);
});
test("rehearsal templates have no routes, cron, R2, provider or production binding",()=>{
 for(const target of ["admin","public"]){
  const config=JSON.parse(readFileSync(new URL("../backend/"+target+"-api/wrangler.http-rehearsal.jsonc",import.meta.url),"utf8")
   .split("\n").filter(s=>!s.trimStart().startsWith("//")).join("\n"));
  assert.equal(config.name,"fbmn-"+target+"-http-rehearsal");assert.equal(config.workers_dev,false);assert.equal(config.preview_urls,false);
  assert.equal(config.main,"./http-rehearsal-entry.mjs");
  assert.equal(Object.hasOwn(config,"vars"),false,"Auth URLs must be injected after a fresh live production lookup");
  for(const k of ["routes","triggers","r2_buckets","services","queues"])assert.equal(Object.hasOwn(config,k),false);
  if(target==="admin")assert.deepEqual(config.hyperdrive,[{binding:"ADMIN_HYPERDRIVE",id:"424c1a1470184416821817fc74d742f7"}]);
  else assert.equal(Object.hasOwn(config,"hyperdrive"),false);
 }
});

test("CEO session uses the existing verified Admin application, preserves actual permission keys only and rolls back",async()=>{
 const permissions=["ceo.overview","ceo.notifications"];
 const f=fixture("admin",{body:{data:{role:"ceo",permissions,channels:["private"],subject:"NEVER_EMIT",email:"NEVER_EMIT"}}});
 const r=await f.run("/v1/admin/ceo-session",{headers:{Authorization:"Bearer fixture"}});
 assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{ok:true,target:"rehearsal",application:"admin",route:"/v1/admin/ceo-session",data:{role:"ceo",permissions}});
 assert.equal(f.captured().path,"/v1/admin/session");
 assert.equal(f.captured().headers.get("Authorization"),"Bearer fixture");
 assert.equal(f.captured().headers.has("X-FBMN-Rehearsal-Token"),false);
 assert.equal(f.calls.at(-2),"ROLLBACK");
 for(const opts of [{headers:{"X-FBMN-Rehearsal-Token":""}},{headers:{Authorization:"Bearer fixture",Origin:"https://example.invalid"}},{method:"POST"}]){
  const denied=fixture("admin");
  assert.ok([401,403,404].includes((await denied.run("/v1/admin/ceo-session",opts)).status));
  assert.deepEqual(denied.calls,[]);
 }
 for(const permissions of [21,["ceo.overview","ceo.overview"],["made.up"],[{}]]){
  const bad=fixture("admin",{body:{data:{role:"owner",permissions}}});
  assert.equal((await bad.run("/v1/admin/ceo-session")).status,503);
 }
 const rejected=fixture("admin",{status:401,noDb:true});
 assert.equal((await rejected.run("/v1/admin/ceo-session")).status,401);
 const wrong=fixture("admin",{identity:{db:"neondb",role:"fbmn_admin_http_staging",login:"fbmn_admin_http_staging"}});
 assert.equal((await wrong.run("/v1/admin/ceo-session")).status,503);
 assert.equal((await fixture("public").run("/v1/admin/ceo-session")).status,404);
});
