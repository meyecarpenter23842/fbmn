import {test} from "node:test";
import assert from "node:assert/strict";
import {createOpsWorker} from "../backend/admin-api/ops-worker-handler.mjs";
import {sanitizeOpsReport} from "../backend/admin-api/ops-report.mjs";
import {currentIntent,fetchOpsReport} from "../scripts/ops-comment-run.mjs";

const TOKEN="a".repeat(64), origin="https://fbmn-db-ops-rehearsal.fbmn-alibaba240185.workers.dev";
const env={FBMN_DB_OPS_TOKEN:TOKEN,OPS_HYPERDRIVE:{connectionString:"test-only"},OPS_RATE_LIMITER:{limit:async()=>({success:true})}};
const req=(path="/v1/db/health",token=TOKEN,method="GET")=>
  new Request(origin+path,{method,headers:{Authorization:"Bearer "+token}});
function fakeFactory(identity={role:"fbmn_ops_readonly",login:"fbmn_ops_readonly",db:"fbmn_rehearsal",read_only:"on"},error=false,target="rehearsal"){
  const calls=[];
  const createClient=()=>{
    calls.push("create");
    return {async connect(){calls.push("connect");},
      async end(){calls.push("end");},
      async query(sql){
        calls.push(sql);
        if(error)throw Error("secret-connection-info");
        if(sql.startsWith("SELECT current_user"))return {rows:[identity]};
        if(sql.startsWith("SELECT"))return {rows:[{server_version_num:180007,secret:"never-return"}]};
        return {rows:[]};
      }};
  };
  return {calls,worker:createOpsWorker({createClient,target})};
}
test("only authorized fixed GET operations may access DB",async()=>{
  const {calls,worker}=fakeFactory();
  for(const [request,status] of [
    [req("/v1/db/health","b".repeat(64)),401],
    [req("/v1/db/health?sql=SELECT"),404],
    [req("/v1/db/production"),404],
    [req("/v1/db/health",TOKEN,"POST"),404],
  ])assert.equal((await worker.fetch(request,env)).status,status);
  assert.equal((await worker.fetch(req(),{...env,OPS_RATE_LIMITER:{limit:async()=>({success:false})}})).status,429);
  assert.equal((await worker.fetch(req(),{...env,OPS_HYPERDRIVE:undefined})).status,503);
  assert.equal(calls.length,0);
});
test("Worker uses readonly identity, strips unexpected data, closes client and prevents caching",async()=>{
  const {calls,worker}=fakeFactory();
  const r=await worker.fetch(req(),env);
  assert.equal(r.status,200);
  assert.equal(r.headers.get("Cache-Control"),"no-store");
  const payload=await r.json();
  assert.deepEqual(payload.report.rows,[{server_version_num:180007}]);
  assert.equal(calls.at(-1),"end");
  assert.ok(calls.includes("BEGIN READ ONLY"));
  assert.ok(calls.includes("ROLLBACK"));
});
test("DB failures and wrong identity expose no driver detail",async()=>{
  for(const f of [fakeFactory(undefined,true),fakeFactory({role:"neondb_owner",db:"neondb",read_only:"on"})]){
    const r=await f.worker.fetch(req(),env);
    assert.equal(r.status,503);
    assert.deepEqual(await r.json(),{ok:false,code:"db_check_failed"});
    assert.equal(f.calls.at(-1),"end");
  }
});
test("report sanitizer rejects unexpected schema, row counts, and nonnumeric values",()=>{
  const health={target:"rehearsal",check:"health",latency_ms:20,rows:[{server_version_num:180007,raw:"hidden"}]};
  assert.deepEqual(sanitizeOpsReport(health,"health").rows,[{server_version_num:180007}]);
  for(const report of [
    {...health,target:"production"},
    {...health,rows:[{server_version_num:"secret"}]},
    {...health,rows:[]},
    {...health,rows:[{server_version_num:-1}]}
  ])assert.throws(()=>sanitizeOpsReport(report,"health"));
  assert.throws(()=>sanitizeOpsReport({target:"rehearsal",check:"counts",latency_ms:1,rows:
    Array.from({length:5},()=>({schema_name:"neon_auth",row_count:1}))},"counts"));
});
test("Actions only forwards token to expected rehearsal HTTPS origin without redirects",async()=>{
  const e={FBMN_DB_OPS_URL:origin,FBMN_DB_OPS_TOKEN:TOKEN};
  const ok=async(url,opts)=>{
    assert.equal(String(url),origin+"/v1/db/health");
    assert.equal(opts.headers.Authorization,"Bearer "+TOKEN);
    assert.equal(opts.redirect,"error");
    return Response.json({ok:true,report:{target:"rehearsal",check:"health",latency_ms:3,rows:[{server_version_num:180007}]}});
  };
  assert.deepEqual((await fetchOpsReport(e,"health",ok)).rows,[{server_version_num:180007}]);
  for(const invalid of ["http://"+origin.slice(8),"https://evil.example","https://fbmn-db-ops-rehearsal.fbmn-alibaba240185.workers.dev/other"]){
    await assert.rejects(()=>fetchOpsReport({...e,FBMN_DB_OPS_URL:invalid},"health",()=>assert.fail("Should not fetch")));
  }
  await assert.rejects(()=>fetchOpsReport(e,"SELECT 1",()=>assert.fail("Should not fetch")));
  await assert.rejects(()=>fetchOpsReport(e,"health",async()=>new Response("secret",{status:503})),/HTTP 503/);
});

const repo="meyecarpenter23842/fbmn", mainSha="1".repeat(40);
const opsEnv={GITHUB_REPOSITORY:repo,GH_TOKEN:"fixture",GITHUB_SHA:mainSha,GITHUB_RUN_ATTEMPT:"1"};
const opsEvent={action:"created",repository:{full_name:repo},issue:{number:131,state:"open"},
 comment:{id:111,body:"/db rehearsal health",created_at:"2026-12-01T01:00:00Z",
   updated_at:"2026-12-01T01:00:00Z",user:{id:33,login:"operator",type:"User"}},sender:{id:33}};
const liveComment={...opsEvent.comment,issue_url:"https://api.github.com/repos/"+repo+"/issues/131"};
function opsMock(comment=liveComment,issue={number:131,state:"open"}){
 return async(url,opts)=>{
  assert.equal(opts.redirect,"error");
  assert.equal(opts.headers.Authorization,"Bearer fixture");
  const p=new URL(url).pathname;
  const values={
   ["/repos/"+repo+"/collaborators/operator/permission"]:{permission:"write",user:{id:33,login:"operator"}},
   ["/repos/"+repo+"/git/ref/heads/main"]:{object:{sha:mainSha}},
   ["/repos/"+repo+"/issues/131"]:issue,
   ["/repos/"+repo+"/issues/comments/111"]:comment
  };
  assert.ok(Object.hasOwn(values,p),"Unexpected API request");
  return values[p]===null?{ok:false,status:404}:{ok:true,json:async()=>values[p]};
 };
}
test("DB read revalidates original comment against live GitHub on both authorize and probe",async()=>{
 const accepted=await currentIntent(opsEnv,opsEvent,opsMock());
 assert.deepEqual(accepted,{kind:"db-read",target:"rehearsal",check:"health"});
 for(const changed of [
   null,{...liveComment,body:"/db rehearsal counts"},
   {...liveComment,updated_at:"2026-12-01T01:01:00Z"},
   {...liveComment,created_at:"2026-12-01T01:01:00Z",updated_at:"2026-12-01T01:01:00Z"},
   {...liveComment,user:{id:34,login:"operator",type:"User"}},
   {...liveComment,issue_url:"https://api.github.com/repos/"+repo+"/issues/132"}
 ]){
   await assert.rejects(()=>currentIntent(opsEnv,opsEvent,opsMock(changed)),/live OPS|edited/);
 }
 await assert.rejects(()=>currentIntent(opsEnv,opsEvent,opsMock(liveComment,{number:131,state:"closed"})),/Issue closed/);
 await assert.rejects(()=>currentIntent({...opsEnv,GITHUB_RUN_ATTEMPT:"2"},opsEvent,
   ()=>assert.fail("Rerun must not query GitHub or DB")),/Rerun denied/);
});

test("live OPS is fixed to its dedicated database and session login; rehearsal cannot cross targets",async()=>{
 const live={role:"fbmn_ops_live_readonly",login:"fbmn_ops_live_readonly",db:"fbmn_live",read_only:"on"};
 const f=fakeFactory(live,false,"production");
 const result=await f.worker.fetch(req(),env);
 assert.equal(result.status,200);
 assert.equal((await result.json()).report.target,"production");
 for(const id of [{...live,db:"fbmn_rehearsal"},{...live,login:"postgres"},{...live,role:"fbmn_ops_readonly"},undefined]){
   const bad=fakeFactory(id,false,"production");
   assert.equal((await bad.worker.fetch(req(),env)).status,503);
 }
 assert.equal((await fakeFactory(live).worker.fetch(req(),env)).status,503);
});
test("live runner uses exact own-account origin, explicit gate and production report",async()=>{
 const url="https://fbmn-db-ops-live.fbmn-alibaba240185.workers.dev";
 const e={FBMN_OPS_DB_TARGET:"production",FBMN_OPS_LIVE_READ_ENABLED:"true",FBMN_DB_OPS_URL:url,FBMN_DB_OPS_TOKEN:TOKEN};
 const payload={ok:true,report:{target:"production",check:"health",latency_ms:3,rows:[{server_version_num:180007}]}};
 const ok=async(u,opts)=>{
  assert.equal(String(u),url+"/v1/db/health");
  assert.equal(opts.redirect,"error");
  assert.equal(opts.headers.Authorization,"Bearer "+TOKEN);
  return Response.json(payload);
 };
 assert.equal((await fetchOpsReport(e,"health",ok)).target,"production");
 for(const changed of [
  {...e,FBMN_OPS_LIVE_READ_ENABLED:"false"},{...e,FBMN_OPS_DB_TARGET:"rehearsal"},
  {...e,FBMN_DB_OPS_URL:origin},{...e,FBMN_DB_OPS_URL:"https://fbmn-db-ops-live.other.workers.dev"},
  {...e,FBMN_DB_OPS_URL:url+"/other"},
 ]) await assert.rejects(()=>fetchOpsReport(changed,"health",()=>assert.fail("Must not send credential")));
 await assert.rejects(()=>fetchOpsReport(e,"health",async()=>Response.json({...payload,report:{...payload.report,target:"rehearsal"}})),/Invalid diagnostic report/);
});
test("production commands require matching target and explicit enablement before using a credential",async()=>{
 const liveEvent={...opsEvent,comment:{...opsEvent.comment,body:"/db health"}};
 const liveComment={...liveEvent.comment,issue_url:"https://api.github.com/repos/"+repo+"/issues/131"};
 const e={...opsEnv,FBMN_OPS_DB_TARGET:"production",FBMN_OPS_LIVE_READ_ENABLED:"true"};
 assert.deepEqual(await currentIntent(e,liveEvent,opsMock(liveComment)),{kind:"db-read",target:"production",check:"health"});
 await assert.rejects(()=>currentIntent(opsEnv,liveEvent,opsMock(liveComment)),/Unexpected diagnostic command/);
 await assert.rejects(()=>currentIntent({...e,FBMN_OPS_LIVE_READ_ENABLED:"false"},liveEvent,opsMock(liveComment)),/not enabled/);
 await assert.rejects(()=>currentIntent(e,opsEvent,opsMock()),/Unexpected diagnostic command/);
});
