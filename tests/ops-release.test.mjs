import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {authorizeOpsRelease,authorizeOpsVps,safeOpsVerificationApiFailure} from "../scripts/authorize-ops-release.mjs";
const dev="meyecarpenter23842/fbmn",up="alibaba240185/fbmn";
const sha="a".repeat(40),reviewed="b".repeat(40),tree="c".repeat(40),upsha="d".repeat(40);
const env={GITHUB_REPOSITORY:dev,GITHUB_REF:"refs/heads/main",GITHUB_SHA:sha,GITHUB_RUN_ATTEMPT:"1",GH_TOKEN:"fixture",
 FBMN_UPSTREAM_READ_TOKEN:"fixture-read",FBMN_OPS_RELEASE_ENABLED:"true"};
const event={action:"created",repository:{full_name:dev},issue:{number:131,state:"open"},
 comment:{id:123,body:"/deploy admin production",user:{id:99,type:"User",login:"new-operator"},
  created_at:"2026-12-01",updated_at:"2026-12-01"},
 sender:{id:99}};
const pr={number:132,state:"closed",merged:true,merged_at:"2026-12-01",merge_commit_sha:sha,
 base:{ref:"main",repo:{full_name:dev}},head:{sha:reviewed,repo:{full_name:dev}}};
const review={id:5,user:{login:"chatgpt-codex-connector[bot]"},updated_at:"2026-12-01",
 body:"<!-- codex-review-state:v1 "+JSON.stringify({code_review:{commit_sha:reviewed,status:"completed",
  has_any_findings:false,has_unresolved_findings:false}})+" -->"};
const checks=["quality","Build isolated public API Worker (dry run only)",
 "Build independent Admin frontend (dry run only)","Bundle Admin Worker (dry run only)"].map((name,id)=>
 ({name,id:id+1,status:"completed",conclusion:"success"}));
function mock(patch={}){
 const payload={
  permission:{permission:"write",user:{id:99,login:"new-operator"}},
  issue:{number:131,state:"open"},
  comment:{...event.comment,issue_url:"https://api.github.com/repos/"+dev+"/issues/131",
   created_at:"2026-12-01",updated_at:"2026-12-01"},
  main:{object:{sha}},devTree:{tree:{sha:tree}},reviewedTree:{tree:{sha:tree}},prs:[pr],pr,
  checks:{total_count:checks.length,check_runs:checks},files:[{filename:"docs/roadmap.md"}],
  ci:{workflow_runs:[{id:1,head_sha:sha,event:"push",status:"completed",conclusion:"success"}]},
  comments:[review],upMain:{object:{sha:upsha}},upTree:{tree:{sha:tree}},
  ...patch};
 return async(url,opts)=>{
  const u=new URL(url);const p=u.pathname;
  assert.equal(opts.redirect,"error");
  assert.equal(opts.headers.Authorization,p.startsWith("/repos/"+up+"/")?"Bearer fixture-read":"Bearer fixture");
  const devPath="/repos/"+dev,upPath="/repos/"+up;
  const map={
    [devPath+"/collaborators/new-operator/permission"]:"permission",
    [devPath+"/issues/131"]:"issue",[devPath+"/issues/comments/123"]:"comment",
    [devPath+"/git/ref/heads/main"]:"main",[devPath+"/git/commits/"+sha]:"devTree",
    [devPath+"/commits/"+sha+"/pulls"]:"prs",[devPath+"/pulls/132"]:"pr",
    [devPath+"/git/commits/"+reviewed]:"reviewedTree",
    [devPath+"/commits/"+reviewed+"/check-runs"]:"checks",
    [devPath+"/pulls/132/files"]:"files",[devPath+"/actions/workflows/ci.yml/runs"]:"ci",
    [devPath+"/issues/132/comments"]:"comments",
    [upPath+"/git/ref/heads/main"]:"upMain",[upPath+"/git/commits/"+upsha]:"upTree"};
  const key=map[p];assert.ok(key,"unexpected path "+p);
  if(payload[key]===null)return {ok:false,status:403};
  return {ok:true,status:200,json:async()=>payload[key]};
 };
}
test("Issue release accepts any authorized writer only with exact clean review and live sync",async()=>{
 assert.deepEqual(await authorizeOpsRelease(env,event,mock()),{sha,target:"admin-production",pr_number:"132",upstream_sha:upsha});
});
test("release denies disabled ops, stale main, changed target, removed collaborator and edited comment",async()=>{
 await assert.rejects(()=>authorizeOpsRelease({...env,FBMN_OPS_RELEASE_ENABLED:"false"},event,mock()),/not enabled/);
 await assert.rejects(()=>authorizeOpsRelease({...env,EXPECTED_TARGET:"website-stage"},event,mock()),/target changed/);
 await assert.rejects(()=>authorizeOpsRelease({...env,EXPECTED_SHA:upsha},event,mock()),/main advanced/);
 await assert.rejects(()=>authorizeOpsRelease(env,event,mock({permission:{permission:"read",user:{id:99,login:"new-operator"}}})),/write-level/);
 await assert.rejects(()=>authorizeOpsRelease(env,event,mock({comment:{...event.comment,issue_url:"https://api.github.com/repos/"+dev+"/issues/131",created_at:"a",updated_at:"b"}})),/edited/);
});
test("release refuses unsynchronized or inaccessible upstream, incomplete checks or review",async()=>{
 await assert.rejects(()=>authorizeOpsRelease(env,event,mock({upTree:{tree:{sha:upsha}}})),/trees differ/);
 await assert.rejects(()=>authorizeOpsRelease(env,event,mock({upMain:null})),/HTTP 403/);
 await assert.rejects(()=>authorizeOpsRelease(env,event,mock({checks:{total_count:0,check_runs:[]}})),/PR CI/);
 await assert.rejects(()=>authorizeOpsRelease(env,event,mock({ci:{workflow_runs:[]}})),/main CI/);
 await assert.rejects(()=>authorizeOpsRelease(env,event,mock({comments:[]})),/Codex/);
});
test("Issue release workflow is command-specific, guarded and does not auto-deploy or change DB",()=>{
 const y=readFileSync(new URL("../.github/workflows/ops-deploy-comment.yml",import.meta.url),"utf8");
 assert.match(y,/issue_comment:/);assert.match(y,/github.event.issue.number == 131/);
 assert.match(y,/FBMN_OPS_RELEASE_ENABLED/);
 assert.match(y,/authorize-ops-release\.mjs authorize/);
 assert.match(y,/authorize-ops-release\.mjs recheck/);
 assert.match(y,/vercel deploy --prebuilt --prod --skip-domain/);
 assert.equal((y.match(/vercel promote "\$STAGED_URL" --yes/g)||[]).length,1);
 assert.equal((y.match(/wrangler deploy --config wrangler.jsonc/g)||[]).length,2);
 assert.doesNotMatch(y,/\bpush:\s*\n\s*branches:|psql |pg_restore |--token=/);
});

test("a rerun cannot reuse the same deployment comment even if every other gate still passes",async()=>{
 const accepted=await authorizeOpsRelease(env,event,mock());
 assert.equal(accepted.sha,sha);
 for(const attempt of ["2","3","0","",undefined]){
   await assert.rejects(()=>authorizeOpsRelease({...env,GITHUB_RUN_ATTEMPT:attempt,
     EXPECTED_SHA:sha,EXPECTED_TARGET:accepted.target},event,
     ()=>assert.fail("Rerun must be rejected before API or release access")),/Rerun denied/);
 }
});
test("release rechecks the live comment after the slower review and upstream checks",async()=>{
 let commentReads=0;
 const fetcher=mock();
 const edited=async(url,options)=>{
  const result=await fetcher(url,options);
  if(url.endsWith("/issues/comments/123") && ++commentReads===2){
    return {ok:true,json:async()=>({...await result.json(),body:"/deploy website production"})};
  }
  return result;
 };
 await assert.rejects(()=>authorizeOpsRelease(env,event,edited),/edited/);
 assert.equal(commentReads,2);
});

test("VPS uses a separate exact reviewed main gate, never enables application releases",async()=>{
 const ev={...event,comment:{...event.comment,body:"/vps ops preflight"}};
 const live={...ev.comment,issue_url:"https://api.github.com/repos/"+dev+"/issues/131"};
 const e={...env,FBMN_OPS_RELEASE_ENABLED:"false"};
 assert.deepEqual(await authorizeOpsVps(e,ev,mock({comment:live})),{sha,target:"preflight",pr_number:"132",upstream_sha:upsha});
 await assert.rejects(()=>authorizeOpsRelease(env,ev,mock({comment:live})),/Not a release command/);
 await assert.rejects(()=>authorizeOpsVps(env,event,mock()),/Not a VPS command/);
 await assert.rejects(()=>authorizeOpsVps(e,ev,mock({comment:live,reviewedTree:{tree:{sha:upsha}}})),/exact reviewed PR/);
 const more=[...checks,{id:101,name:"Additional exact-head smoke",status:"completed",conclusion:"failure"}];
 await assert.rejects(()=>authorizeOpsVps(e,ev,mock({comment:live,checks:{total_count:more.length,check_runs:more}})),/all exact-head checks green/);
 await assert.rejects(()=>authorizeOpsVps(e,ev,mock({comment:live,upMain:null})),/HTTP 403/);
 await assert.rejects(()=>authorizeOpsVps({...e,GITHUB_RUN_ATTEMPT:"2"},ev,()=>assert.fail("Rerun must be rejected before API")),/Rerun denied/);
});

test("VPS gate reports only fixed API stage and HTTP status, not response bodies or raw network errors",async()=>{
 const ev={...event,comment:{...event.comment,body:"/vps ops preflight"}};
 const live={...ev.comment,issue_url:"https://api.github.com/repos/"+dev+"/issues/131"};
 const e={...env,FBMN_OPS_RELEASE_ENABLED:"false"};
 await assert.rejects(()=>authorizeOpsVps(e,ev,mock({comment:live,upMain:null})),
   error=>safeOpsVerificationApiFailure(error)==="GitHub API upstream-ref HTTP 403");
 const base=mock({comment:live});
 await assert.rejects(()=>authorizeOpsVps(e,ev,async(url,opts)=>{
   if(url.includes("/check-runs"))throw Error("secret URL or credential");
   return base(url,opts);
 }),error=>safeOpsVerificationApiFailure(error)==="GitHub API pr-checks unavailable"&&!error.message.includes("secret"));
});
