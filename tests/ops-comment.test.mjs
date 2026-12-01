import {test} from "node:test";
import assert from "node:assert/strict";
import {parseOpsComment} from "../scripts/authorize-ops-comment.mjs";
import {runOpsDbCheck} from "../backend/admin-api/ops-db-probe.mjs";

const repo="meyecarpenter23842/fbmn";
const event=(body, id=319881287)=>({
  action:"created", repository:{full_name:repo}, issue:{number:131,state:"open"},
  comment:{id:123,body,user:{id,type:"User"}},sender:{id},
});
test("OPS commands explicitly distinguish production and rehearsal",()=>{
  assert.deepEqual(parseOpsComment(event("/db health"),repo),{kind:"db-read",target:"production",check:"health"});
  assert.deepEqual(parseOpsComment(event("/db rehearsal counts",289114331),repo),{kind:"db-read",target:"rehearsal",check:"counts"});
  assert.deepEqual(parseOpsComment(event("/deploy admin worker staging"),repo),{kind:"deploy",target:"admin-worker-live"});
});
test("OPS rejects wrong issue, PR, repo, edits, non-Owner, spoofing and injected commands",()=>{
  const e=event("/db health");
  for(const bad of [
    {...e,issue:{...e.issue,number:72}},
    {...e,issue:{...e.issue,state:"closed"}},
    {...e,issue:{...e.issue,pull_request:{url:"x"}}},
    {...e,action:"edited"},
    {...e,repository:{full_name:"alibaba240185/fbmn"}},
    {...e,sender:{id:1}},
    event("/db health",1),
    event("/db health\n"),
    event("/db health; DROP TABLE x"),
    event("/db SELECT * FROM neon_auth.user"),
    event("/deploy admin production",289114331),
  ]) assert.throws(()=>parseOpsComment(bad,repo));
  assert.throws(()=>parseOpsComment(e,"alibaba240185/fbmn"));
});
function fakeClient(identity={role:"fbmn_ops_readonly",db:"fbmn_rehearsal",read_only:"on"}){
  const calls=[];
  return {calls,async query(sql){
    calls.push(sql);
    if(sql.startsWith("SELECT current_user"))return {rows:[identity]};
    if(sql.startsWith("SELECT"))return {rows:[{server_version_num:180007}]};
    return {rows:[]};
  }};
}
test("probe requires a read-only transaction and exact database/role, then rolls back",async()=>{
  const c=fakeClient();
  const r=await runOpsDbCheck(c,"health");
  assert.equal(r.target,"rehearsal");
  assert.equal(r.rows[0].server_version_num,180007);
  assert.equal(c.calls[0],"BEGIN READ ONLY");
  assert.equal(c.calls.at(-1),"ROLLBACK");
  assert.equal(c.calls.length,6);
});
test("probe refuses wrong DB/role, write mode, and arbitrary input",async()=>{
  for(const id of [{role:"neondb_owner",db:"fbmn_rehearsal",read_only:"on"},
    {role:"fbmn_ops_readonly",db:"neondb",read_only:"on"},
    {role:"fbmn_ops_readonly",db:"fbmn_rehearsal",read_only:"off"}]){
    const c=fakeClient(id);
    await assert.rejects(()=>runOpsDbCheck(c,"health"),/Unexpected database identity/);
    assert.equal(c.calls.at(-1),"ROLLBACK");
    assert.equal(c.calls.length,5);
  }
  const c=fakeClient();
  await assert.rejects(()=>runOpsDbCheck(c,"SELECT * FROM x"));
  assert.equal(c.calls.length,0);
});
