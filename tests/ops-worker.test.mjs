import {test} from "node:test";
import assert from "node:assert/strict";
import {createOpsWorker} from "../backend/admin-api/ops-worker-handler.mjs";
import {sanitizeOpsReport} from "../backend/admin-api/ops-report.mjs";
import {fetchOpsReport} from "../scripts/ops-comment-run.mjs";

const TOKEN="a".repeat(64), origin="https://fbmn-db-ops-rehearsal.example.workers.dev";
const env={FBMN_DB_OPS_TOKEN:TOKEN,OPS_HYPERDRIVE:{connectionString:"test-only"},OPS_RATE_LIMITER:{limit:async()=>({success:true})}};
const req=(path="/v1/db/health",token=TOKEN,method="GET")=>
  new Request(origin+path,{method,headers:{Authorization:"Bearer "+token}});
function fakeFactory(identity={role:"fbmn_ops_readonly",db:"fbmn_rehearsal",read_only:"on"},error=false){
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
  return {calls,worker:createOpsWorker({createClient})};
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
  for(const invalid of ["http://"+origin.slice(8),"https://evil.example","https://fbmn-db-ops-rehearsal.example.workers.dev/other"]){
    await assert.rejects(()=>fetchOpsReport({...e,FBMN_DB_OPS_URL:invalid},"health",()=>assert.fail("Should not fetch")));
  }
  await assert.rejects(()=>fetchOpsReport(e,"SELECT 1",()=>assert.fail("Should not fetch")));
  await assert.rejects(()=>fetchOpsReport(e,"health",async()=>new Response("secret",{status:503})),/HTTP 503/);
});
