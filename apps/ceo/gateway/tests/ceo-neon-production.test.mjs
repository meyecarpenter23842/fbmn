import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolveNeonAuthProduction} from "../lib/neon-production-metadata.mjs";
import {parseCeoNeonConnection,ceoNeonConfigured,withVerifiedCeoNeonClient} from "../lib/ceo-neon-production.mjs";
const role="fbmn_ceo_push_login",host="ep-fixture-live.c-7.us-east-2.aws.neon.tech",project="lively-paper-20200386";
const raw="postgresql://"+role+":p%40ss@"+host+"/neondb?sslmode=require&channel_binding=require";
const env={FBMN_CEO_PUSH_DATABASE_URL:raw,FBMN_NEON_API_KEY:"fixture-key"};
const branch={id:"br-fixture-live",project_id:project,name:"production",primary:true,default:true,current_state:"ready"};
const ep={id:"ep-fixture-live",host,hosts:{read_write_host:host},project_id:project,branch_id:branch.id,type:"read_write",disabled:false};
function resolver(branches=[branch],endpoints=[ep]){
 return opts=>resolveNeonAuthProduction({...opts,fetchImpl:async(url,o)=>{
  assert.equal(o.method,"GET");assert.equal(o.redirect,"error");assert.equal(o.cache,"no-store");
  assert.equal(o.headers.Authorization,"Bearer fixture-key");assert.ok(o.signal);
  const u=new URL(url);
  assert.equal(u.origin,"https://console.neon.tech");
  return Response.json(u.pathname.endsWith("/branches")?{branches}:{endpoints});
 }});
}
function fixture({row={db:"neondb",role,login:role},queryError=false,resolveProduction=resolver(),acquireError=false,e=env}={}){
 const calls=[];
 return {calls,execute:()=>withVerifiedCeoNeonClient({
  env:e,resolveProduction,
  acquireClient:async config=>{
   calls.push("acquire");
   if(acquireError)throw Error("private credential");
   assert.equal(config.host,host);assert.equal(config.database,"neondb");assert.equal(config.user,role);
   assert.equal(config.password,"p@ss");assert.deepEqual(config.ssl,{rejectUnauthorized:true,servername:host});
   return {async query(sql){calls.push(sql);if(queryError)throw Error("private query error");
    return {rows:row===null?[]:[row]};},release(){calls.push("release")}};
  },
  run:async client=>{calls.push("business");assert.ok(client);return "ok"}
 })};
}
test("direct production URI is strict, canonicalized and cannot override TLS/host/database/role",()=>{
 assert.equal(ceoNeonConfigured(env),true);
 assert.equal(ceoNeonConfigured({...env,FBMN_NEON_API_KEY:undefined}),false);
 for(const bad of [
  raw.replace("/neondb","/other"),raw.replace(role,"neondb_owner"),raw.replace(host,host.replace("live.","live-pooler.")),
  raw.replace(host,"evil.example"),raw.replace(host,host+":5433"),raw+"&host=evil.example",raw+"&dbname=other",
  raw+"&sslmode=disable",raw.replace("sslmode=require","sslmode=disable"),raw+"&sslrootcert=x",raw+"#bad",
  raw.replace("p%40ss",""),raw.replace("postgresql:","http:")]){
   assert.equal(parseCeoNeonConnection(bad),null,bad);
 }
 const parsed=parseCeoNeonConnection(raw);
 assert.equal(parsed.host,host);assert.equal(parsed.database,"neondb");
 assert.equal(parsed.ssl.rejectUnauthorized,true);
 assert.equal(parsed.enableChannelBinding,true);
});
test("fresh authoritative endpoint metadata precedes same-client identity and business callback",async()=>{
 const f=fixture();
 assert.equal(await f.execute(),"ok");
 assert.deepEqual(f.calls,["acquire","SELECT current_database() AS db,current_user AS role,session_user AS login","business","release"]);
});
test("stale, disabled, cross-branch, ambiguous endpoints or missing/unavailable metadata never acquire or mutate",async()=>{
 for(const r of [
  resolver([{...branch,primary:false}]),resolver([{...branch,default:false}]),resolver([branch,branch]),
  resolver([branch],[{...ep,branch_id:"br-old"}]),resolver([branch],[{...ep,disabled:true}]),
  resolver([branch],[{...ep,id:"ep-stale",host:host.replace("fixture-live","stale"),hosts:{read_write_host:host.replace("fixture-live","stale")}}]),
  async()=>{throw Error("metadata private detail")}
 ]){
  const f=fixture({resolveProduction:r});
  await assert.rejects(f.execute(),/^Error: ceo_db_unavailable$/);
  assert.deepEqual(f.calls,[]);
 }
 for(const e of [{...env,FBMN_NEON_API_KEY:""},{...env,FBMN_CEO_PUSH_DATABASE_URL:raw.replace("/neondb","/other")} ]){
  const f=fixture({e});
  await assert.rejects(f.execute(),/push_not_configured/);assert.deepEqual(f.calls,[]);
 }
});
test("wrong connected DB/current role/session role, no identity, or query failure never runs callback; acquired client released",async()=>{
 for(const row of [{db:"other",role,login:role},{db:"neondb",role:"postgres",login:role},
  {db:"neondb",role,login:"postgres"},null]){
  const f=fixture({row});
  await assert.rejects(f.execute(),/ceo_db_unavailable/);
  assert.equal(f.calls.includes("business"),false);assert.equal(f.calls.at(-1),"release");
 }
 const q=fixture({queryError:true});
 await assert.rejects(q.execute(),/ceo_db_unavailable/);
 assert.equal(q.calls.includes("business"),false);assert.equal(q.calls.at(-1),"release");
 const a=fixture({acquireError:true});
 await assert.rejects(a.execute(),/ceo_db_unavailable/);
 assert.deepEqual(a.calls,["acquire"]);
});
test("legacy pg path uses verified connection only; remote transports remain separate",()=>{
 const source=readFileSync(new URL("../lib/ceo-push-db.ts",import.meta.url),"utf8");
 assert.match(source,/return withVerifiedCeoNeonClient\(/);
 assert.match(source,/new Pool\(\{\.\.\.config/);
 assert.doesNotMatch(source,/connectionString:/);
 assert.ok(source.indexOf('if(mode==="hyperdrive-rehearsal"||mode==="hyperdrive-vps"){')<source.indexOf("return withVerifiedCeoNeonClient("));
});
