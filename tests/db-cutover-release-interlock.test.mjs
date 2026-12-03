import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assertReviewedReceipt,assertReleaseAligned,assertCandidateConfigs,assertCeoBuildEnv,recordPublishedRelease} from "../scripts/assert-db-release-alignment.mjs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const sha="a".repeat(40),admin="12345678-1234-1234-1234-123456789abc",pub="22345678-1234-1234-1234-123456789abc";
const receipt={phase:"verified",database:"fbmn_live",ceoTransport:"hyperdrive-vps",sourceBusinessWritersFenced:true,
 finalParity:true,runtimeIdentityAccepted:true,releaseSha:sha,adminVersion:admin,publicVersion:pub,ceoDeployment:"dpl_test",
 evidenceUrl:"https://github.com/meyecarpenter23842/fbmn/pull/132#issuecomment-123"};
const env={GITHUB_REPOSITORY:"meyecarpenter23842/fbmn",GITHUB_RUN_ATTEMPT:"1",FBMN_RELEASE_SHA:sha,GITHUB_SHA:sha,GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"issue_comment",
 GH_TOKEN:"fixture",CLOUDFLARE_API_TOKEN:"fixture",VERCEL_TOKEN:"fixture"};
const hd=[
 ["424c1a1470184416821817fc74d742f7","fbmn_admin_http_staging",5],
 ["69bb17ecf6d341e6821c01da6d77fe24","fbmn_p5_public_login",10],
 ["ce187373580a4577ad65604dc4aa9bc0","fbmn_ceo_push_login",10]];
const name="futurebook-mien-nam-admin-api-staging";
const plain=(name,text)=>({name,type:"plain_text",text}),binding=(name,id)=>({name,type:"hyperdrive",id});
const a=[plain("EXPECTED_DB_NAME","fbmn_live"),plain("EXPECTED_ADMIN_DB_ROLE",hd[0][1]),binding("ADMIN_HYPERDRIVE",hd[0][0]),
 binding("CEO_HYPERDRIVE",hd[2][0]),{name:"FBMN_CEO_DB_OPS_TOKEN",type:"secret_text"}];
const p=[plain("EXPECTED_DB_NAME","fbmn_live"),plain("EXPECTED_DB_ROLE",hd[1][1]),binding("HYPERDRIVE",hd[1][0]),
 {name:"CHATBOT_GATEWAY",type:"service",service:name,entrypoint:"ChatbotGateway"}];
function fake(opts={}){
 return async(url,request)=>{
  assert.equal(request.method,"GET");assert.equal(request.redirect,"error");
  if(opts.unavailable)return {ok:false};
  if(url.includes("api.github.com")){
   if(url.includes("/deployments?"))return Response.json([]);
   if(url.includes("/git/commits/"))return Response.json({tree:{sha:url.includes("alibaba240185")&&opts.upstreamDrift?"c".repeat(40):"d".repeat(40)}});
   return Response.json({object:{sha:opts.main||sha}});
  }
  if(url.includes("api.vercel.com"))return Response.json({id:opts.ceo||receipt.ceoDeployment,projectId:"prj_aR7k1l9K9CRhIE7Ao1yAaIKnL26B",
   readyState:"READY",target:"production"});
  const cf=result=>Response.json({success:true,result});
  if(url.endsWith("/deployments"))return cf({deployments:[{versions:[{version_id:url.includes(name)?admin:opts.publicVersion||pub,
   percentage:opts.percentage??100}]}]});
  if(url.includes("/versions/")){
   const isAdmin=url.includes(name);
   return cf({id:isAdmin?admin:(opts.publicVersion||pub),resources:{bindings:isAdmin?opts.adminBindings||a:opts.publicBindings||p}});
  }
  const [id,user,limit]=hd.find(([id])=>url.endsWith(id))||[];
  assert.ok(id,"unexpected verification URL");
  return cf({id,origin:{database:opts.database||"fbmn_live",user:opts.user||user,service_id:"01a23077-fdb9-7703-a753-bfc528ca6952"},
   caching:{disabled:true},origin_connection_limit:limit});
 };
}
test("checked-in historical cutover receipt is complete; pending still fails closed before network or secret use",async()=>{
 const checkedIn=JSON.parse(read("backend/postgresql/db-cutover-release.json"));
 assert.equal(assertReviewedReceipt(checkedIn),checkedIn);
 const pending={phase:"pending"};
 await assert.rejects(()=>assertReleaseAligned(pending,{},null,()=>assert.fail("network")),/pending/);
 assert.throws(()=>assertReviewedReceipt({...receipt,runtimeIdentityAccepted:false}),/incomplete/);
 assert.throws(()=>assertReviewedReceipt({...receipt,ceoDeployment:""}),/evidence/);
});
test("only exact, single-version active Admin/Public/CEO live alignment can reopen ordinary release",async()=>{
 await assertReleaseAligned(receipt,env,sha,fake());
 for(const opts of [{publicVersion:"stale"},{percentage:50},{database:"neondb"},{user:"postgres"},{ceo:"dpl_stale"},
  {publicBindings:[...p.slice(1),plain("EXPECTED_DB_NAME","neondb")]},{adminBindings:a.slice(0,-1)},{unavailable:true},{upstreamDrift:true}]){
  await assert.rejects(()=>assertReleaseAligned(receipt,env,sha,fake(opts)),/BLOCKED/);
 }
 await assert.rejects(()=>assertReleaseAligned(receipt,env,sha,fake({main:"b".repeat(40)})),/stale/);
 await assert.rejects(()=>assertReleaseAligned(receipt,{...env,GITHUB_RUN_ATTEMPT:"2"},sha,fake()),/fresh/);
 await assert.rejects(()=>assertReleaseAligned(receipt,env,"b".repeat(40),fake()),/fresh/);
});
test("candidate cannot revert a Worker or CEO to Neon independently",()=>{
 const config=path=>JSON.parse(read(path).split("\n").filter(x=>!x.trimStart().startsWith("//")).join("\n"));
 const a=config("backend/admin-api/wrangler.jsonc"),p=config("backend/public-api/wrangler.jsonc");
 assertCandidateConfigs(a,p);
 assert.throws(()=>assertCandidateConfigs({...a,vars:{...a.vars,EXPECTED_DB_NAME:"neondb"}},p),/target/);
 assert.throws(()=>assertCandidateConfigs(a,{...p,hyperdrive:[{binding:"HYPERDRIVE",id:"old"}]}),/binding/);
 assertCeoBuildEnv("production",{FBMN_CEO_DB_TRANSPORT:"hyperdrive-vps",FBMN_ADMIN_API_BASE_URL:"https://"+name+".fbmn-alibaba240185.workers.dev",
  FBMN_CEO_DB_OPS_TOKEN:"a".repeat(64)});
 for(const target of ["production","preview"])assert.throws(()=>assertCeoBuildEnv(target,{FBMN_CEO_DB_TRANSPORT:"neon"}),/explicit/);
});
test("all ordinary production deployment and promotion steps are preceded by the executable interlock",()=>{
 for(const path of ["admin-worker-staging-comment-deploy","public-worker-staging-comment-deploy","ops-deploy-comment",
  "dl12d-ceo-deploy","admin-production-comment-deploy","deploy-comment"]){
  const y=read(".github/workflows/"+path+".yml");
  assert.match(y,/assert-db-release-alignment\.mjs --phase-only/);
  const steps=y.split(/^      - name: /m);
  let count=0;
  for(let i=1;i<steps.length;i++){
   if(/wrangler deploy --config wrangler\.jsonc|vercel deploy --prebuilt[^\n]*--prod|vercel promote /m.test(steps[i])){
    assert.match(steps[i-1],/assert-db-release-alignment\.mjs (worker|web|admin|ceo)/,path);
    count++;
   }
  }
  assert.ok(count>0,path);
 }
 const deploy=JSON.parse(read("backend/public-api/package.json")).scripts.deploy;
 assert.doesNotMatch(deploy,/wrangler/);
 assert.match(deploy,/serialized GitHub release workflow/);
 assert.match(deploy,/process\.exit\(1\)/);
});

test("every publishing job shares the same repository-wide lock until the last mutation",()=>{
 const group="fbmn-coordinated-db-production-release";
 for(const path of ["admin-worker-staging-comment-deploy","public-worker-staging-comment-deploy","ops-deploy-comment",
  "dl12d-ceo-deploy","admin-production-comment-deploy","deploy-comment"]){
  const y=read(".github/workflows/"+path+".yml");
  assert.doesNotMatch(y,/^concurrency:/m,"unrelated comments must not acquire the production lock");
  const jobs=y.split(/^  (?=[a-z-]+:\n)/m).slice(1);
  let count=0;
  for(const job of jobs){
   if(!/wrangler deploy --config wrangler\.jsonc|vercel deploy --prebuilt|vercel promote /.test(job))continue;
   assert.ok(job.includes("    concurrency:\n      group: "+group+"\n      cancel-in-progress: false\n"),path);
   assert.equal((job.match(/^\s+group:/gm)||[]).length,1,path);
   assert.match(job,/assert-db-release-alignment\.mjs (worker|web|admin|ceo)/);
   count++;
  }
  assert.equal(count,path==="ops-deploy-comment"?4:1,path);
 }
});
test("a release cannot use a separate concurrency namespace in the primary repo",async()=>{
 await assert.rejects(()=>assertReleaseAligned(receipt,{...env,GITHUB_REPOSITORY:"alibaba240185/fbmn"},sha,fake()),/fresh/);
});


test("a stale Issue event cannot release a newer checkout",async()=>{
 await assert.rejects(()=>assertReleaseAligned(receipt,{...env,GITHUB_SHA:"b".repeat(40)},sha,fake()),/fresh/);
});


test("post-publish readback records only the exact new version, never an unrelated drift",async()=>{
 const published="32345678-1234-1234-1234-123456789abc";
 const job={...env,GITHUB_RUN_ID:"123",GITHUB_JOB:"public-worker",GITHUB_WORKFLOW_REF:"meyecarpenter23842/fbmn/.github/workflows/ops-deploy-comment.yml@refs/heads/main"};
 const bot={login:"github-actions[bot]",id:41898282,type:"Bot"},posts=[];
 const api=async(url,request)=>{
  if(request.method==="GET")return fake({publicVersion:published})(url,request);
  posts.push({url,body:JSON.parse(request.body)});
  const body=posts.at(-1).body;
  if(url.endsWith("/deployments"))return Response.json({id:1,sha,creator:bot,...body});
  return Response.json({...body,creator:bot});
 };
 await recordPublishedRelease(receipt,job,sha,"public-worker",published,api);
 assert.equal(posts.length,2);
 assert.equal(posts[0].body.payload.providerId,published);
 assert.equal(posts[0].body.payload.component,"public-worker");
 // No record when actual traffic does not match the CLI version or when a
 // different provider's live state drifts; do not silently adopt it.
 posts.length=0;
 await assert.rejects(()=>recordPublishedRelease(receipt,job,sha,"public-worker",pub,api),/BLOCKED/);
 assert.equal(posts.length,0);
 await assert.rejects(()=>recordPublishedRelease(receipt,job,sha,"public-worker",published,fake({publicVersion:published,ceo:"dpl_drift"})),/BLOCKED/);
});
