import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {latestReleaseIds,recordEvidence,parseWranglerVersion,assertEvidenceContext} from "../scripts/db-release-evidence.mjs";
const sha="a".repeat(40),current="b".repeat(40),repo="meyecarpenter23842/fbmn";
const id="12345678-1234-1234-1234-123456789abc",next="22345678-1234-1234-1234-123456789abc";
const receipt={adminVersion:id,publicVersion:id,ceoDeployment:"dpl_initial"};
const component="public-worker",environment="fbmn-db-alignment-"+component;
const bot={login:"github-actions[bot]",id:41898282,type:"Bot"};
const start="2026-12-03T15:00:00Z",at="2026-12-03T15:00:01Z",end="2026-12-03T15:00:02Z";
const runId="123456789",log_url="https://github.com/"+repo+"/actions/runs/"+runId;
const payload={version:1,component,providerId:next,sha,runId};
const deployment={id:101,creator:bot,task:"fbmn-db-alignment-v1",environment,production_environment:true,transient_environment:false,sha,payload,created_at:at};
const status={creator:bot,state:"success",environment,log_url,created_at:at};
const run={id:Number(runId),run_attempt:1,event:"issue_comment",head_branch:"main",head_sha:sha,repository:{full_name:repo},head_repository:{full_name:repo},path:".github/workflows/ops-deploy-comment.yml",status:"completed",conclusion:"success"};
const job={name:"Deploy existing Public Worker STAGING without replacing bindings",conclusion:"success",steps:[
 {name:"Assert reviewed DB cutover and current live deployment alignment",number:5,conclusion:"success"},
 {name:"Deploy only the existing public Worker with verified live vars",number:6,conclusion:"success"},
 {name:"Record reviewed DB release evidence",number:7,conclusion:"success",started_at:start,completed_at:end}]};
function reader(o={}){
 return async path=>{
  if(path.startsWith("/deployments?"))return path.includes(environment)?o.list??[deployment]:[];
  if(path==="/deployments/101/statuses?per_page=1")return o.statuses??[status];
  if(path==="/actions/runs/"+runId)return o.run??run;
  if(path==="/actions/runs/"+runId+"/attempts/1/jobs?per_page=100")return o.jobs??{total_count:1,jobs:[job]};
  if(path==="/compare/"+sha+"..."+current)return o.compare??{status:"ahead",merge_base_commit:{sha}};
  throw Error("Unexpected metadata request");
 };
}
test("original cutover IDs bootstrap; a proven exact successor advances only its component",async()=>{
 assert.deepEqual(await latestReleaseIds(receipt,current,async()=>[]),receipt);
 assert.deepEqual(await latestReleaseIds(receipt,current,reader()),{...receipt,publicVersion:next});
 assert.deepEqual(await latestReleaseIds(receipt,current,reader({list:[{...deployment,payload:JSON.stringify(payload)}]})),{...receipt,publicVersion:next});
});
test("missing, forged, stale, failed or wrong-component evidence cannot be adopted",async()=>{
 for(const o of [
  {list:[{...deployment,creator:{...bot,id:1}}]},
  {list:[{...deployment,payload:{...payload,component:"ceo"}}]},
  {list:[{...deployment,payload:{...payload,providerId:"secret"}}]},
  {list:[{...deployment,created_at:"2026-12-03T14:00:00Z"}]},
  {statuses:[]},{statuses:[{...status,state:"failure"}]},
  {statuses:[{...status,log_url:"https://example.com/"}]},
  {run:{...run,run_attempt:2}},{run:{...run,head_sha:current}},
  {run:{...run,event:"pull_request"}},{run:{...run,path:".github/workflows/other.yml"}},
  {run:{...run,status:"in_progress"}},{run:{...run,conclusion:"failure"}},
  {jobs:{total_count:2,jobs:[job]}},
  {jobs:{total_count:1,jobs:[{...job,steps:job.steps.slice(0,2)}]}},
  {jobs:{total_count:1,jobs:[{...job,steps:job.steps.map(s=>({...s,conclusion:"skipped"}))}]}},
  {compare:{status:"diverged",merge_base_commit:{sha:current}}}
 ])await assert.rejects(()=>latestReleaseIds(receipt,current,reader(o)),/BLOCKED/);
});
const env={GITHUB_REPOSITORY:repo,GITHUB_EVENT_NAME:"issue_comment",GITHUB_REF:"refs/heads/main",GITHUB_RUN_ATTEMPT:"1",GITHUB_RUN_ID:runId,GITHUB_SHA:sha,FBMN_RELEASE_SHA:sha,GITHUB_JOB:component,GITHUB_WORKFLOW_REF:repo+"/.github/workflows/ops-deploy-comment.yml@refs/heads/main"};
test("metadata writer is limited to the exact reviewed release job and fixed record fields",async()=>{
 const requests=[];
 const request=async(path,method,body)=>{requests.push({path,method,body});return path==="/deployments"?deployment:status;};
 assert.equal(await recordEvidence(component,next,env,request),101);
 assert.equal(requests.length,2);
 assert.deepEqual(requests[0].body.payload,payload);
 assert.equal(requests[0].body.auto_merge,false);
 assert.equal(requests[1].body.state,"success");
 for(const change of [{GITHUB_SHA:current},{GITHUB_JOB:"website"},{GITHUB_EVENT_NAME:"push"},{GITHUB_RUN_ATTEMPT:"2"},{GITHUB_WORKFLOW_REF:repo+"/.github/workflows/other.yml@refs/heads/main"}])
  await assert.rejects(()=>recordEvidence(component,next,{...env,...change},()=>assert.fail("write")),/BLOCKED/);
 assert.throws(()=>assertEvidenceContext(env,"ceo"),/BLOCKED/);
});
test("Wrangler capture accepts one exact CLI version and rejects ambiguous or malformed output",()=>{
 assert.equal(parseWranglerVersion("Uploaded Worker\nCurrent Version ID: "+next+"\n"),next);
 for(const s of ["",next,"Current Version ID: "+next+"\nCurrent Version ID: "+next,"Current Version ID: secret","Current Version ID: "+next+" extra"])assert.throws(()=>parseWranglerVersion(s),/BLOCKED/);
});
test("all anchored publishers record evidence immediately after successful publish, before releasing the lock",()=>{
 for(const name of ["ops-deploy-comment","admin-worker-staging-comment-deploy","public-worker-staging-comment-deploy","dl12d-ceo-deploy"]){
  const y=readFileSync(new URL("../.github/workflows/"+name+".yml",import.meta.url),"utf8");
  const steps=y.split(/^      - name: /m);
  const publishing=steps.map((s,i)=>({s,i})).filter(x=>/wrangler deploy --config wrangler\.jsonc|vercel deploy --prebuilt --prod/.test(x.s));
  assert.equal(publishing.length,name==="ops-deploy-comment"?4:1);
  for(const {s,i} of publishing){
   if(!/wrangler deploy|Deploy only CEO project/.test(s))continue; // Website/Admin do not change the anchored IDs.
   assert.match(steps[i+1],/^Record reviewed DB release evidence\n/);
   assert.match(steps[i+1],/assert-db-release-alignment\.mjs --record/);
  }
 }
});
