/** Issue #131 release gate: authorized collaborator + reviewed exact main +
 * live upstream tree match. Never synthesizes an Owner identity or executes comment text.
 * This module does not deploy or mutate GitHub state.
 */
import {readFileSync,appendFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {authorizeOpsComment,verifyLiveOpsComment} from "./authorize-ops-comment.mjs";
import {latestReview,checksGreen,needsCeoBuildChecks} from "./authorize-ceo-issue-deploy.mjs";

const DEV="meyecarpenter23842/fbmn", UPSTREAM="alibaba240185/fbmn";
const BASE_CHECKS=["quality","Build isolated public API Worker (dry run only)",
  "Build independent Admin frontend (dry run only)","Bundle Admin Worker (dry run only)"];
const hash=value=>typeof value==="string"&&/^[a-f0-9]{40}$/.test(value);
const need=(ok,message)=>{if(!ok)throw Error(message);};
export async function authorizeOpsRelease(env,event,fetcher=fetch) {
  return authorizeReviewedOps(env,event,fetcher,"deploy");
}
// Separate fixed intent; never set the application release enable flag for SSH.
export async function authorizeOpsVps(env,event,fetcher=fetch) {
  return authorizeReviewedOps(env,event,fetcher,"vps");
}
async function authorizeReviewedOps(env,event,fetcher,kind) {
  need(env.GITHUB_RUN_ATTEMPT==="1","Rerun denied; submit a fresh Issue comment");
  need(env.GITHUB_REPOSITORY===DEV && env.GITHUB_REF==="refs/heads/main" &&
    hash(env.GITHUB_SHA),"Unexpected release workflow context");
  const intent=await authorizeOpsComment(event,DEV,env.GH_TOKEN,fetcher);
  need(intent.kind===kind,kind==="deploy"?"Not a release command":"Not a VPS command");
  if(env.EXPECTED_TARGET)need(intent.target===env.EXPECTED_TARGET,"Release target changed");
  if(kind==="deploy")need(env.FBMN_OPS_RELEASE_ENABLED==="true","Issue releases not enabled after migration acceptance");
  async function get(path,token=env.GH_TOKEN) {
    need(typeof token==="string"&&token.length>0,"Missing GitHub read token");
    const response=await fetcher("https://api.github.com/"+path,{
      headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json",
        "X-GitHub-Api-Version":"2022-11-28"},
      redirect:"error",signal:AbortSignal.timeout(15000)
    });
    need(response.ok,"GitHub release verification HTTP "+response.status);
    return response.json();
  }
  async function pages(path) {
    const result=[];
    for(let page=1;page<=50;page++){
      const batch=await get(path+(path.includes("?")?"&":"?")+"per_page=100&page="+page);
      need(Array.isArray(batch),"Invalid release verification list");
      result.push(...batch);
      if(batch.length<100)return result;
    }
    throw Error("Release verification pagination limit");
  }
  await verifyLiveOpsComment(event,DEV,env.GH_TOKEN,fetcher);
  const main=await get("repos/"+DEV+"/git/ref/heads/main");
  const sha=main.object?.sha;
  need(hash(sha)&&sha===env.GITHUB_SHA&&(!env.EXPECTED_SHA||sha===env.EXPECTED_SHA),
    "Trusted main advanced; issue a new comment");
  const dev=await get("repos/"+DEV+"/git/commits/"+sha);
  const tree=dev.tree?.sha;
  need(hash(tree),"Invalid main tree");
  const prs=await pages("repos/"+DEV+"/commits/"+sha+"/pulls");
  const matching=prs.filter(p=>p.merged_at&&p.merge_commit_sha===sha&&
    p.base?.ref==="main"&&p.base?.repo?.full_name===DEV&&p.head?.repo?.full_name===DEV);
  need(matching.length===1&&Number.isSafeInteger(matching[0].number),"Main must be the latest reviewed same-repo PR merge");
  const number=matching[0].number;
  const pr=await get("repos/"+DEV+"/pulls/"+number);
  const reviewed=pr.head?.sha;
  need(pr.number===number&&pr.state==="closed"&&pr.merged===true&&pr.merge_commit_sha===sha&&
    pr.base?.ref==="main"&&pr.base?.repo?.full_name===DEV&&pr.head?.repo?.full_name===DEV&&hash(reviewed),
    "Reviewed PR identity mismatch");
  // SSH receives a privileged OS credential; require the exact reviewed full tree.
  if(kind==="vps"){
    const reviewedCommit=await get("repos/"+DEV+"/git/commits/"+reviewed);
    need(reviewedCommit.tree?.sha===tree,"Main tree differs from exact reviewed PR");
  }
  const checks=await get("repos/"+DEV+"/commits/"+reviewed+"/check-runs?per_page=100");
  need(Array.isArray(checks.check_runs)&&checks.total_count===checks.check_runs.length,
    "Incomplete PR check results");
  const files=await pages("repos/"+DEV+"/pulls/"+number+"/files");
  const extra=checks.check_runs.filter(x=>x.name==="flutter"||x.name==="gateway").map(x=>x.name);
  const required=[...new Set([...BASE_CHECKS,...(needsCeoBuildChecks(files.map(x=>x.filename))?["flutter","gateway"]:extra)])];
  need(checksGreen(checks.check_runs,required),"Required PR CI not green");
  if(kind==="vps"){
    const latestByName=new Map();
    for(const check of checks.check_runs){
      if(!latestByName.has(check.name)||latestByName.get(check.name).id<check.id)latestByName.set(check.name,check);
    }
    need([...latestByName.values()].every(check=>check.status==="completed"&&check.conclusion==="success"),"VPS requires all exact-head checks green");
  }
  const runs=await get("repos/"+DEV+"/actions/workflows/ci.yml/runs?head_sha="+sha+"&event=push&per_page=100");
  const latest=(runs.workflow_runs||[]).filter(x=>x.head_sha===sha&&x.event==="push")
    .sort((a,b)=>b.id-a.id)[0];
  need(latest?.status==="completed"&&latest.conclusion==="success","Latest main CI not green");
  const review=latestReview(await pages("repos/"+DEV+"/issues/"+number+"/comments"),reviewed);
  need(review?.status==="completed"&&review.has_any_findings===false&&
    review.has_unresolved_findings===false,"Exact PR head Codex review not clean");
  // The repository-scoped default token cannot always read upstream.
  // A separate contents-read-only secret may be supplied; no receipt or bypass.
  const upstreamToken=env.FBMN_UPSTREAM_READ_TOKEN||env.GH_TOKEN;
  const upstreamRef=await get("repos/"+UPSTREAM+"/git/ref/heads/main",upstreamToken);
  const upstreamSha=upstreamRef.object?.sha;
  need(hash(upstreamSha),"Invalid upstream main");
  const upstream=await get("repos/"+UPSTREAM+"/git/commits/"+upstreamSha,upstreamToken);
  need(upstream.tree?.sha===tree,"Dev and upstream main trees differ");
  const finalDev=await get("repos/"+DEV+"/git/ref/heads/main");
  const finalUp=await get("repos/"+UPSTREAM+"/git/ref/heads/main",upstreamToken);
  need(finalDev.object?.sha===sha&&finalUp.object?.sha===upstreamSha,"Main advanced during authorization");
  // Check actor and live comment again after the slower CI/review/sync requests.
  await authorizeOpsComment(event,DEV,env.GH_TOKEN,fetcher);
  await verifyLiveOpsComment(event,DEV,env.GH_TOKEN,fetcher);
  return {sha,target:intent.target,pr_number:String(number),upstream_sha:upstreamSha};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const env=process.env;
    const event=JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,"utf8"));
    const result=await authorizeOpsRelease(env,event);
    if(process.argv[2]==="authorize"){
      appendFileSync(env.GITHUB_OUTPUT,Object.entries(result).map(([key,value])=>key+"="+value+"\n").join(""));
    }else if(process.argv[2]!=="recheck"||!env.EXPECTED_SHA||!env.EXPECTED_TARGET){
      throw Error("Unsupported release gate mode");
    }
    console.log("Verified OPS release target, reviewed main and live upstream sync: "+result.target+" "+result.sha.slice(0,12));
  }catch(error){
    console.error("OPS release denied: "+(error instanceof Error?error.message:"verification failed"));
    process.exitCode=1;
  }
}
