import {test} from "node:test";
import assert from "node:assert/strict";
import {authorizeOpsComment} from "../scripts/authorize-ops-comment.mjs";
import {runOpsDbCheck} from "../backend/admin-api/ops-db-probe.mjs";

const repo="meyecarpenter23842/fbmn";
const event=(body,id=55555,login="new-operator")=>({
  action:"created", repository:{full_name:repo}, issue:{number:131,state:"open"},
  comment:{id:123,body,user:{id,login,type:"User"}},sender:{id},
});
function permissionResponse(e, permission="write", overrides={}){
  return async (url, options)=>{
    assert.equal(url,"https://api.github.com/repos/"+repo+"/collaborators/"+e.comment.user.login+"/permission");
    assert.equal(options.headers.Authorization,"Bearer test-token");
    assert.equal(options.redirect,"error");
    return {ok:true,json:async()=>({permission,user:{id:e.comment.user.id,login:e.comment.user.login},...overrides})};
  };
}
const authorize=(e,p="write")=>authorizeOpsComment(e,repo,"test-token",permissionResponse(e,p));
test("any current write-level collaborator can read and deploy without fixed account IDs",async()=>{
  for(const id of [55555,319881287,289114331,67890]){
    assert.deepEqual(await authorize(event("/db health",id)),{kind:"db-read",target:"production",check:"health"});
    assert.deepEqual(await authorize(event("/db rehearsal counts",id),"admin"),{kind:"db-read",target:"rehearsal",check:"counts"});
    assert.deepEqual(await authorize(event("/deploy admin worker staging",id)),{kind:"deploy",target:"admin-worker-live"});
    assert.deepEqual(await authorize(event("/vps ops preflight",id)),{kind:"vps",target:"preflight"});
    assert.deepEqual(await authorize(event("/vps ops provision",id),"admin"),{kind:"vps",target:"provision"});
    assert.deepEqual(await authorize(event("/vps db tables",id)),{kind:"vps",target:"db-tables"});
    assert.deepEqual(await authorize(event("/vps db describe fbmn_catalog.skus",id)),{kind:"vps",target:"db-describe:fbmn_catalog.skus"});
  }
});
test("OPS rejects invalid events and commands before permission lookup",async()=>{
  const e=event("/db health");
  const never=async()=>{assert.fail("Invalid event must not reach permission API");};
  for(const bad of [
    {...e,issue:{...e.issue,number:72}},
    {...e,issue:{...e.issue,state:"closed"}},
    {...e,issue:{...e.issue,pull_request:{url:"x"}}},
    {...e,action:"edited"},
    {...e,repository:{full_name:"alibaba240185/fbmn"}},
    {...e,sender:{id:1}},
    event("/db health",1,"../injected"),
    event("/db health\n"),
    event("/db health; DROP TABLE x"),
    event("/db SELECT * FROM neon_auth.user"),
    event("/vps ops provision\n"),
    event("/vps ops preflight; whoami"),
    event("/vps ssh cat /etc/shadow"),
    event("/vps ops provision fbmn_rehearsal"),
    event("/vps db count pg_catalog.pg_authid"),
    event("/vps db count fbmn_admin.t1;DROP"),
    event("/vps db describe fbmn_admin.t1\n"),
    event("/vps db count neon_auth.user"),
    event("/vps db SELECT * FROM fbmn_catalog.skus"),
  ]) await assert.rejects(()=>authorizeOpsComment(bad,repo,"test-token",never),/Invalid OPS|Unsupported OPS/);
  await assert.rejects(()=>authorizeOpsComment(e,"alibaba240185/fbmn","test-token",never),/Invalid OPS/);
});
test("OPS denies read-only and removed collaborators; verifies actual identity; fails closed",async()=>{
  for(const command of ["/db health","/deploy admin production","/vps ops preflight","/vps ops provision"]){
    const e=event(command);
    for(const p of ["read","none","unknown",undefined,null]){
      await assert.rejects(()=>authorizeOpsComment(e,repo,"test-token",permissionResponse(e,p,{permission:p})),/requires current write-level/);
    }
    await assert.rejects(()=>authorizeOpsComment(e,repo,"test-token",permissionResponse(e,"admin",{user:{id:1,login:e.comment.user.login}})),/requires current write-level/);
    await assert.rejects(()=>authorizeOpsComment(e,repo,"test-token",permissionResponse(e,"admin",{user:{id:e.comment.user.id,login:"other-user"}})),/requires current write-level/);
    await assert.rejects(()=>authorizeOpsComment(e,repo,"test-token",async()=>({ok:false,status:403})),/Unable to verify/);
    await assert.rejects(()=>authorizeOpsComment(e,repo,"test-token",async()=>{throw Error("network failure");}),/Unable to verify/);
    await assert.rejects(()=>authorizeOpsComment(e,repo,"",async()=>{}),/Missing OPS permission token/);
  }
});
function fakeClient(identity={role:"fbmn_ops_readonly",login:"fbmn_ops_readonly",db:"fbmn_rehearsal",read_only:"on"}){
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
