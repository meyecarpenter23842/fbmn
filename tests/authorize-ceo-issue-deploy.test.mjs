import {test} from "node:test";
import assert from "node:assert/strict";
import {approveCommand,checksGreen,latestReview,needsCeoBuildChecks,ownerSyncProof,verifyLiveStageCommand,assertStageCodexReview} from "../scripts/authorize-ceo-issue-deploy.mjs";
const valid={repo:"meyecarpenter23842/fbmn",issue:"72",actor:"alibaba240185",command:"/deploy ceo production"};
test("Owner can deploy CEO only from Issue 72 with exact comment",()=>{
 assert.equal(approveCommand(valid),"production");
 assert.equal(approveCommand({...valid,command:"/deploy ceo preview"}),"preview");
 assert.equal(approveCommand({...valid,command:"/stage db cutover"}),"production");
 assert.throws(()=>approveCommand({...valid,actor:"stranger",command:"/stage db cutover"}));
 assert.throws(()=>approveCommand({...valid,pr:true,command:"/stage db cutover"}));
 for(const p of [{issue:"71"},{actor:"stranger"},{pr:true},{command:"/deploy admin production"},
   {command:"/deploy ceo production\n"},{repo:"alibaba240185/fbmn"}])
  assert.throws(()=>approveCommand({...valid,...p}));
});
test("CI check latest state must be success for every required job",()=>{
 const names=["flutter","gateway"];
 const a=[{id:1,name:"flutter",status:"completed",conclusion:"success"},
  {id:2,name:"gateway",status:"completed",conclusion:"success"}];
 assert.equal(checksGreen(a,names),true);
 assert.equal(checksGreen(a.slice(0,1),names),false);
 assert.equal(checksGreen([...a,{id:3,name:"gateway",status:"in_progress"}],names),false);
});
test("Old Codex clean result cannot override newer running status",()=>{
 const sha="1".repeat(40);
 const c=(id,date,data)=>({id,updated_at:date,user:{login:"chatgpt-codex-connector[bot]"},
  body:"<!-- codex-review-state:v1 "+JSON.stringify({code_review:{commit_sha:sha,...data}})+" -->"});
 const clean={status:"completed",has_any_findings:false,has_unresolved_findings:false};
 const running={status:"running",has_any_findings:null,has_unresolved_findings:null};
 assert.equal(latestReview([c(1,"2026-11-11T00:00:00Z",clean),
  c(2,"2026-11-11T00:01:00Z",running)],sha).status,"running");
 assert.equal(latestReview([c(1,"2026-11-11T00:00:00Z",clean)],sha).has_any_findings,false);
 assert.equal(latestReview([c(1,"2026-11-11T00:00:00Z",clean)],"2".repeat(40)),undefined);
});

test("Path-filtered Flutter and gateway checks are needed only for CEO changes",()=>{
 assert.equal(needsCeoBuildChecks(["app/page.tsx","docs/roadmap.md"]),false);
 assert.equal(needsCeoBuildChecks(["apps/ceo/gateway/lib/owner-gate.ts"]),true);
 assert.equal(needsCeoBuildChecks([".github/workflows/dl12d-ceo-deploy.yml"]),true);
});

test("Trusted owner sync receipt must bind dev/main SHA and exact tree",()=>{
 const dev="1".repeat(40),tree="2".repeat(40),up="3".repeat(40);
 const payload="<!-- fbmn-ceo-sync-proof:v1 "+JSON.stringify({
  dev_sha:dev,upstream_sha:up,tree_sha:tree})+" -->";
 const valid={id:123,created_at:"2026-11-11T05:56:00Z",
  updated_at:"2026-11-11T05:56:00Z",user:{login:"meyecarpenter23842"},body:payload};
 assert.equal(ownerSyncProof([valid],dev,tree)?.upstream,up);
 assert.equal(ownerSyncProof([{...valid,user:{login:"stranger"}}],dev,tree),undefined);
 assert.equal(ownerSyncProof([valid],"4".repeat(40),tree),undefined);
 assert.equal(ownerSyncProof([valid],dev,"4".repeat(40)),undefined);
});

test("staging re-fetches exact unedited live Owner comment and fails closed on withdrawal",async()=>{
 const created="2026-12-02T09:00:00Z",id="123456789";
 const env={GITHUB_REPOSITORY:"meyecarpenter23842/fbmn",ISSUE_NUMBER:"72",REQUESTED_BY:"alibaba240185",DEPLOY_COMMAND:"/stage db cutover",IS_PULL_REQUEST:"false",
  STAGE_COMMENT_ID:id,STAGE_COMMENT_CREATED_AT:created,STAGE_COMMENT_UPDATED_AT:created,GH_TOKEN:"fixture"};
 const valid={id:Number(id),issue_url:"https://api.github.com/repos/meyecarpenter23842/fbmn/issues/72",user:{login:"alibaba240185",type:"User"},body:"/stage db cutover",created_at:created,updated_at:created};
 let calls=0;
 const fetcher=(c=valid,ok=true)=>async(url,opts)=>{
  calls++;assert.equal(url,"https://api.github.com/repos/meyecarpenter23842/fbmn/issues/comments/"+id);
  assert.equal(opts.method,"GET");assert.equal(opts.cache,"no-store");assert.equal(opts.redirect,"error");
  return {ok,json:async()=>c};
 };
 assert.equal(await verifyLiveStageCommand(env,fetcher()),true);
 assert.equal(await verifyLiveStageCommand(env,fetcher()),true);
 assert.equal(calls,2);
 for(const patch of [{body:"cancel"},{updated_at:"2026-12-02T09:00:01Z"},{created_at:"2026-12-01T09:00:00Z"},{id:99},{user:{login:"other",type:"User"}},{user:{login:"alibaba240185",type:"Bot"}},{issue_url:"https://api.github.com/repos/meyecarpenter23842/fbmn/issues/73"}])
  await assert.rejects(()=>verifyLiveStageCommand(env,fetcher({...valid,...patch})),/changed or withdrawn/);
 await assert.rejects(()=>verifyLiveStageCommand(env,fetcher(valid,false)),/unavailable or withdrawn/);
 await assert.rejects(()=>verifyLiveStageCommand(env,async()=>{throw Error("network")}),/unavailable or withdrawn/);
 for(const patch of [{STAGE_COMMENT_ID:""},{STAGE_COMMENT_UPDATED_AT:"2026-12-02T09:01:00Z"},{ISSUE_NUMBER:"73"},{REQUESTED_BY:"stranger"},{IS_PULL_REQUEST:"true"}])
  await assert.rejects(()=>verifyLiveStageCommand({...env,...patch},()=>assert.fail("network must not run")));
});

test("stage-only authorizer accepts actual exact-head bot receipt only with complete review evidence",async()=>{
 const sha="603b4aefcf1ee869d95ebaebd13be5b734bc4108",short=sha.slice(0,9),time="2026-12-02T09:12:09Z";
 const bot={login:"chatgpt-codex-connector[bot]",type:"Bot"};
 const receipt={id:7340531414,user:bot,created_at:time,updated_at:time,
  body:"<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues. :rocket:\n\n**Reviewed commit:** \x60"+short+"\x60\n\n<details>About Codex</details>"};
 const older="c11bb8d131b6b28e4535c696cf8ceb274051d15c";
 const read=({commit=sha,reviews=[],findings=[],fresh=[receipt]}={})=>async path=>{
  if(path==="commits/"+short)return {sha:commit};
  if(path==="pulls/132/reviews?per_page=100&page=1")return reviews;
  if(path==="pulls/132/comments?per_page=100&page=1")return findings;
  if(path==="issues/132/comments?per_page=100&page=1"){
   if(fresh instanceof Error)throw fresh;
   return fresh.slice(0,100);
  }
  if(path==="issues/132/comments?per_page=100&page=2")return fresh.slice(100,200);
  throw Error("Unexpected evidence endpoint");
 };
 await assert.doesNotReject(()=>assertStageCodexReview([receipt],sha,132,read()));
 await assert.doesNotReject(()=>assertStageCodexReview([receipt],sha,132,read({reviews:[{user:bot,commit_id:older}],findings:[{user:bot,commit_id:sha,original_commit_id:older}]})));
 for(const patch of [{user:{login:"owner",type:"User"}},{user:{...bot,type:"User"}},{body:receipt.body.replace(short,older.slice(0,9))},{body:receipt.body.replace("Didn't find any major issues.","Found problems.")}])
  await assert.rejects(()=>assertStageCodexReview([{...receipt,...patch}],sha,132,read()),/No exact-head/);
 for(const opts of [{commit:older},{reviews:[{user:bot,commit_id:sha,state:"COMMENTED"}]},{findings:[{user:bot,original_commit_id:sha,commit_id:sha}]},{findings:[{user:bot}]}])
  await assert.rejects(()=>assertStageCodexReview([receipt],sha,132,read(opts)),/commit abbreviation|findings/);
 const later={id:receipt.id+1,updated_at:"2026-12-02T09:13:00Z",user:{login:"owner",type:"User"},body:"@codex review"};
 await assert.rejects(()=>assertStageCodexReview([receipt,later],sha,132,read()),/newer Codex/);
 const running={...later,user:bot,body:"<!-- codex-review-state:v1 "+JSON.stringify({code_review:{commit_sha:sha,status:"running"}})+" -->"};
 await assert.rejects(()=>assertStageCodexReview([receipt,running],sha,132,read()),/outstanding/);
 for(const fresh of [[receipt,later],[receipt,running],
  [...Array.from({length:99},(_,i)=>({id:i+1,user:{login:"owner",type:"User"},body:"ordinary comment"})),receipt,later]])
  await assert.rejects(()=>assertStageCodexReview([receipt],sha,132,read({fresh})),/newer Codex|structured state/);
 for(const fresh of [[],[{...receipt,body:receipt.body+" edited"}],[{...receipt,updated_at:later.updated_at}]])
  await assert.rejects(()=>assertStageCodexReview([receipt],sha,132,read({fresh})),/changed or disappeared/);
 await assert.rejects(()=>assertStageCodexReview([receipt],sha,132,read({fresh:new Error("fresh comments unavailable")})),/fresh comments unavailable/);
 await assert.doesNotReject(()=>assertStageCodexReview([receipt],sha,132,read({fresh:[receipt,{...later,body:"ordinary comment"}]})));
 const order=[],readFixture=read();
 await assert.doesNotReject(()=>assertStageCodexReview([receipt],sha,132,async path=>{order.push(path);return readFixture(path);}));
 assert.deepEqual(order,["commits/"+short,"pulls/132/reviews?per_page=100&page=1","pulls/132/comments?per_page=100&page=1","issues/132/comments?per_page=100&page=1"]);
 await assert.rejects(()=>assertStageCodexReview([receipt],sha,132,async()=>{throw Error("unavailable")}),/unavailable/);
});

test("stage structured clean state cannot authorize after a newer request or changed snapshot",async()=>{
 const sha="124ea2ee3df34873f8c7d8c364fbd49183da7c93";
 const bot={login:"chatgpt-codex-connector[bot]",type:"Bot"};
 const time="2026-12-02T10:15:37Z",later="2026-12-02T10:16:00Z";
 const clean={id:1000,user:bot,created_at:time,updated_at:time,
  body:"<!-- codex-review-state:v1 "+JSON.stringify({code_review:{commit_sha:sha,status:"completed",has_any_findings:false,has_unresolved_findings:false}})+" -->"};
 const request={id:1001,user:{login:"owner",type:"User"},created_at:later,updated_at:later,body:"@codex review"};
 const status={...request,user:bot,body:"<!-- codex-review-state:v1 "+JSON.stringify({code_review:{commit_sha:sha,status:"running"}})+" -->"};
 const ordinary={...request,body:"ordinary comment"};
 const read=(fresh=[clean])=>async path=>{
  if(fresh instanceof Error)throw fresh;
  if(path==="issues/132/comments?per_page=100&page=1")return fresh.slice(0,100);
  if(path==="issues/132/comments?per_page=100&page=2")return fresh.slice(100,200);
  throw Error("Unexpected evidence endpoint");
 };
 await assert.doesNotReject(()=>assertStageCodexReview([clean],sha,132,read()));
 await assert.doesNotReject(()=>assertStageCodexReview([clean,ordinary],sha,132,read([clean,ordinary])));
 for(const newer of [request,{...request,body:"@codex address that feedback"},{...request,created_at:time,updated_at:time},{...request,user:bot,body:"Review in progress"}])
  await assert.rejects(()=>assertStageCodexReview([clean,newer],sha,132,()=>assert.fail("stale initial state must not fetch")),/newer Codex/);
 for(const fresh of [[clean,request],[clean,status],
  [...Array.from({length:99},(_,i)=>({id:i+1,user:{login:"owner",type:"User"},body:"ordinary comment"})),clean,request]])
  await assert.rejects(()=>assertStageCodexReview([clean],sha,132,read(fresh)),/newer Codex/);
 for(const fresh of [[],[{...clean,body:clean.body+" edited"}],[{...clean,updated_at:later}]])
  await assert.rejects(()=>assertStageCodexReview([clean],sha,132,read(fresh)),/changed or disappeared/);
 await assert.rejects(()=>assertStageCodexReview([clean],sha,132,read(new Error("fresh comments unavailable"))),/fresh comments unavailable/);
 await assert.rejects(()=>assertStageCodexReview([{...clean,user:{...bot,type:"User"}}],sha,132,read()),/Invalid Codex review evidence identity/);
});


test("stage pairs the runner-visible completed null/null state only with an independently verified exact-head clean receipt",async()=>{
 const sha="cd7cb204228035b6f986106eed08025e7c560e16",short=sha.slice(0,10);
 const bot={login:"chatgpt-codex-connector[bot]",type:"Bot"};
 const receipt={id:7343606141,user:bot,created_at:"2026-12-02T11:13:27Z",updated_at:"2026-12-02T11:13:27Z",
  body:"<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues. Can't wait for the next one!\n\n**Reviewed commit:** \x60"+short+"\x60\n"};
 const payload={commit_sha:sha,status:"completed",has_any_findings:null,has_unresolved_findings:null};
 const state={id:7304565391,user:bot,created_at:"2026-12-01T07:51:19Z",updated_at:"2026-12-02T11:13:29Z"};
 const structured=(patch={},extra={})=>({...state,...extra,body:"<!-- codex-review-state:v1 "+JSON.stringify({code_review:{...payload,...patch}})+" -->"});
 const unknown=structured(),pair=[unknown,receipt];
 const read=({fresh=pair,reviews=[],findings=[],resolved=sha}={})=>async path=>{
  if(path==="commits/"+short)return {sha:resolved};
  if(path==="pulls/132/reviews?per_page=100&page=1")return reviews;
  if(path==="pulls/132/comments?per_page=100&page=1")return findings;
  if(path==="issues/132/comments?per_page=100&page=1")return fresh.slice(0,100);
  if(path==="issues/132/comments?per_page=100&page=2")return fresh.slice(100,200);
  throw Error("Unexpected evidence endpoint");
 };
 await assert.doesNotReject(()=>assertStageCodexReview(pair,sha,132,read()));
 await assert.doesNotReject(()=>assertStageCodexReview(pair,sha,132,read({fresh:[
  ...Array.from({length:99},(_,i)=>({id:i+1,user:{login:"owner",type:"User"},body:"ordinary comment"})),unknown,receipt]})));
 await assert.rejects(()=>assertStageCodexReview([unknown],sha,132,read()),/No exact-head clean/);
 for(const patch of [{status:"running"},{status:"failed"},{has_any_findings:true},{has_unresolved_findings:true},
  {has_any_findings:false},{has_unresolved_findings:false},{has_any_findings:undefined},{has_unresolved_findings:undefined}])
  await assert.rejects(()=>assertStageCodexReview([structured(patch),receipt],sha,132,read()),/outstanding findings/);
 for(const other of [{...unknown,user:{...bot,type:"User"}},{...unknown,updated_at:"2026-12-02T11:13:30Z"}])
  await assert.rejects(()=>assertStageCodexReview([other,receipt],sha,132,read()),/identity|changed or disappeared/);
 for(const opts of [{reviews:[{user:bot,commit_id:sha}]},{findings:[{user:bot,original_commit_id:sha}]},{resolved:"1".repeat(40)}])
  await assert.rejects(()=>assertStageCodexReview(pair,sha,132,read(opts)),/findings|commit abbreviation/);
 const request={id:receipt.id+1,user:{login:"owner",type:"User"},created_at:"2026-12-02T11:13:28Z",updated_at:"2026-12-02T11:13:28Z",body:"@codex review"};
 const otherStatus={...request,user:bot,body:"Review pending"};
 for(const newer of [request,otherStatus,{...request,updated_at:state.updated_at},{...request,updated_at:receipt.updated_at}]){
  await assert.rejects(()=>assertStageCodexReview([...pair,newer],sha,132,read()),/newer Codex/);
  await assert.rejects(()=>assertStageCodexReview(pair,sha,132,read({fresh:[...pair,newer]})),/newer Codex/);
 }
 for(const fresh of [[receipt],[unknown],[structured({has_any_findings:true}),receipt],[{...unknown,body:unknown.body+" edited"},receipt],
  [{...unknown,updated_at:"2026-12-02T11:13:30Z"},receipt],[unknown,{...receipt,body:receipt.body+" edited"}]])
  await assert.rejects(()=>assertStageCodexReview(pair,sha,132,read({fresh})),/structured state|changed or disappeared/);
});
