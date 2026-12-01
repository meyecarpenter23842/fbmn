import test from "node:test";
import assert from "node:assert/strict";
import { verifyProductionSource, writeExclusiveArchive, PROJECT_ID } from "../backup-guards.mjs";
const host="ep-example.c-7.us-east-2.aws.neon.tech";
const url="postgresql://user:password@"+host+"/neondb?sslmode=require";
const branch={id:"br-production",name:"production",default:true,primary:true,project_id:PROJECT_ID};
const endpoint={id:"ep-example",host,branch_id:branch.id,project_id:PROJECT_ID,type:"read_write",disabled:false};
function mockFetch({branches=[branch],endpoints=[endpoint],ok=true}={}) {
  return async (u,options)=>{
    assert.equal(options.headers.Authorization,"Bearer synthetic-key");
    assert.equal(options.redirect,"error");
    assert.ok(u.startsWith("https://console.neon.tech/api/v2/projects/"+PROJECT_ID+"/"));
    return {ok,json:async()=>u.endsWith("/branches")?{branches}:{endpoints}};
  };
}
test("source guard resolves current primary default production and matching direct endpoint",async()=>{
  const s=await verifyProductionSource(url,"synthetic-key",mockFetch());
  assert.equal(s.branch_id,branch.id);
  assert.equal(s.production_branch_name,"production");
  assert.equal(s.production_branch_verified,true);
  assert.equal(s.endpoint_id,endpoint.id);
  assert.equal(s.database,"neondb");
  assert.equal(s.host,host);
});
test("source guard rejects stale, nonproduction, disabled, wrong project and ambiguous metadata",async()=>{
  for (const fixture of [
    {branches:[{...branch,name:"backup"}]},
    {branches:[{...branch,primary:false}]},
    {branches:[branch,{...branch,id:"br-duplicate"}]},
    {branches:[{...branch,project_id:"other-project"}]},
    {endpoints:[{...endpoint,branch_id:"br-stale"}]},
    {endpoints:[{...endpoint,disabled:true}]},
    {endpoints:[{...endpoint,host:"ep-other.neon.tech"}]},
    {ok:false}
  ]) await assert.rejects(verifyProductionSource(url,"synthetic-key",mockFetch(fixture)));
});
test("source guard rejects connection overrides, insecure SSL, pooled and foreign host",async()=>{
  const noFetch=()=>{throw new Error("should not request metadata");};
  for (const bad of [url+"&host=other.neon.tech",url+"&sslmode=disable",
    url.replace("sslmode=require","sslmode=disable"),url.replace(host,"example.org"),
    url+"&options=-csearch_path=x",url.replace(host,host+":1234")])
    await assert.rejects(verifyProductionSource(bad,"synthetic-key",noFetch),
      /invalid_neon_url|unexpected_neon_url_parameter|insecure_neon_ssl/);
  await assert.rejects(verifyProductionSource(url.replace("ep-example","ep-example-pooler"),"synthetic-key",mockFetch()),/neon_endpoint_not_production/);
  await assert.rejects(verifyProductionSource(url,"",noFetch),/missing_neon_api_key/);
});
test("archive write or sync failure removes only its own incomplete output",async()=>{
  for (const stage of ["write","sync","close"]) {
    let removed=0,closed=0;
    const fs={open:async(path,flags,mode)=>{
      assert.equal(flags,"wx");assert.equal(mode,0o600);
      return {writeFile:async()=>{if(stage==="write")throw Error("disk failure");},
        sync:async()=>{if(stage==="sync")throw Error("disk failure");},
        close:async()=>{closed++;if(stage==="close"&&closed===1)throw Error("disk failure");}};
    },unlink:async()=>{removed++;}};
    await assert.rejects(writeExclusiveArchive("backup.enc.json","ciphertext",fs),/disk failure/);
    assert.equal(removed,1);assert.ok(closed>=1);
  }
});
test("archive existing file remains untouched; failed cleanup is explicit",async()=>{
  let removed=0;
  await assert.rejects(writeExclusiveArchive("existing","ciphertext",{
    open:async()=>{throw Error("EEXIST");},unlink:async()=>{removed++;}
  }),/EEXIST/);
  assert.equal(removed,0);
  await assert.rejects(writeExclusiveArchive("new","ciphertext",{
    open:async()=>({writeFile:async()=>{throw Error("disk");},close:async()=>{}}),
    unlink:async()=>{throw Error("permission");}
  }),/incomplete_archive_cleanup_failed/);
});
test("successful archive write flushes and closes without unlinking",async()=>{
  const calls=[];
  await writeExclusiveArchive("new","ciphertext",{
    open:async()=>({writeFile:async()=>calls.push("write"),sync:async()=>calls.push("sync"),close:async()=>calls.push("close")}),
    unlink:async()=>calls.push("unlink")
  });
  assert.deepEqual(calls,["write","sync","close"]);
});
