/** Dedicated first-cutover staging. No promotion, routes, schedules or DB writes. */
import {readFileSync,readdirSync,appendFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {parseEnv} from "node:util";
import {createHash} from "node:crypto";
import {assertCandidateConfigs,assertCeoBuildEnv} from "./assert-db-release-alignment.mjs";
import {verifyLiveStageCommand} from "./authorize-ceo-issue-deploy.mjs";

const root=new URL("../",import.meta.url);
const DEV="meyecarpenter23842/fbmn";
const CF="https://api.cloudflare.com/client/v4/accounts/b6ea0f0aebc80950df1b4768c430c8df";
const V="https://api.vercel.com";
const TEAM="?teamId=team_hUFtVIsg2fKzwGlfi2Lrw1du";
const CEO="prj_aR7k1l9K9CRhIE7Ao1yAaIKnL26B";
const OLD_CEO="dpl_G8k6gEc3okuBHKrWiURJzNb25eVP";
const ADMIN="futurebook-mien-nam-admin-api-staging";
const PUBLIC="futurebook-mien-nam-public-api-staging";
const OLD={ [ADMIN]:"a97a08c4-6cac-4437-bd04-f1c3a62ac50a",[PUBLIC]:"e9192f16-cec2-4dc4-b926-4638543015b6"};
const SECRET_STAGE="a2725bd9-b80b-4b48-a2e4-31317f6c5118";
const ADMIN_SECRETS=["CHATBOT_CREDENTIAL_KEY","FBMN_CEO_PUSH_DISPATCH_SECRET","FBMN_CEO_DB_OPS_TOKEN"];
const SHA=/^[0-9a-f]{40}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const need=(ok,msg)=>{if(!ok)throw Error("FBMN CUTOVER STAGE BLOCKED: "+msg)};
export function assertPendingStage(receipt,env,checkout){
 need(receipt?.phase==="pending","cutover is no longer pending");
 need(env.GITHUB_REPOSITORY===DEV&&env.GITHUB_RUN_ATTEMPT==="1","not a fresh dev repository run");
 if(checkout!==undefined)need(SHA.test(env.FBMN_RELEASE_SHA||"")&&checkout===env.FBMN_RELEASE_SHA&&env.DEPLOY_TARGET==="production","wrong approved checkout or target");
}
export function makeBindings(cfg){
 const result=[
  ...Object.entries(cfg.vars||{}).map(([name,text])=>({type:"plain_text",name,text})),
  ...(cfg.hyperdrive||[]).map(x=>({type:"hyperdrive",name:x.binding,id:x.id})),
  ...(cfg.r2_buckets||[]).map(x=>({type:"r2_bucket",name:x.binding,bucket_name:x.bucket_name})),
  ...(cfg.ratelimits||[]).map(x=>({type:"ratelimit",name:x.name,namespace_id:x.namespace_id,simple:x.simple})),
  ...(cfg.services||[]).map(x=>({type:"service",name:x.binding,service:x.service,entrypoint:x.entrypoint})),
  ...(cfg.name===ADMIN?ADMIN_SECRETS.map(name=>({type:"inherit",name,version_id:SECRET_STAGE})):[])
 ];
 need(new Set(result.map(x=>x.name)).size===result.length,"duplicate binding name");
 return result;
}
// Only the worker-ID API supports an explicit immutable inheritance source.
export function workerVersionRequest(cfg,filename,bytes,checkout){
 need([ADMIN,PUBLIC].includes(cfg.name)&&SHA.test(checkout),"unexpected Worker or commit");
 need(typeof filename==="string"&&/^[A-Za-z0-9_.-]+\.(js|mjs)$/.test(filename)&&Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<1000000,"invalid module");
 const bindings=makeBindings(cfg);
 need(bindings.filter(b=>b.type==="inherit").every(b=>b.version_id===SECRET_STAGE),"unpinned inherited binding");
 return {
  path:"/workers/workers/"+encodeURIComponent(cfg.name)+"/versions?deploy=false",
  body:{main_module:filename,compatibility_date:cfg.compatibility_date,compatibility_flags:cfg.compatibility_flags,bindings,
   annotations:{"workers/tag":"fbmn-cutover-"+checkout,"workers/message":"FBMN coordinated cutover STAGED ONLY; do not activate independently"},
   modules:[{name:filename,content_type:"application/javascript+module",content_base64:bytes.toString("base64")}]}
 };
}
export function assertStagedBindings(expected,actual){
 need(Array.isArray(actual)&&actual.length===expected.length,"staged binding count differs");
 for(const b of expected){
  const a=actual.find(x=>x.name===b.name);
  need(a&&actual.filter(x=>x.name===b.name).length===1,"missing or repeated binding: "+b.name);
  if(b.type==="inherit"){need(b.version_id===SECRET_STAGE&&a.type==="secret_text","secret inheritance failed: "+b.name);continue;}
  for(const [k,v] of Object.entries(b)){
   const match=k==="simple"?a.simple?.limit===v.limit&&a.simple?.period===v.period:a[k]===v;
   need(match,"staged binding differs: "+b.name+"/"+k);
  }
 }
}
// Log a fixed operation label and status only. Never print response bodies,
// request URLs, secrets, or exceptions from the underlying HTTP library.
export async function requestStageControlPlane(label,url,token,body,fetcher=fetch){
 need(/^(GitHub main|Cloudflare (Admin|Public) (deployments|subdomain|schedules|versions|version detail|version upload)|Cloudflare Hyperdrive (Admin|Public|CEO)|Vercel (CEO custom alias|CEO platform alias|CEO project|staged CEO))$/.test(label),"invalid control-plane operation");
 const method=body?"POST":"GET";
 let r;
 try{
  r=await fetcher(url,{method,body:body?JSON.stringify(body):undefined,headers:{Authorization:"Bearer "+token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(body?120000:20000)});
 }catch{need(false,label+" "+method+" network request failed");}
 need(r?.ok,label+" "+method+" HTTP "+(Number.isInteger(r?.status)&&r.status>=100&&r.status<=599?r.status:"unknown"));
 try{return await r.json();}catch{need(false,label+" "+method+" invalid JSON");}
}
function config(path){return JSON.parse(readFileSync(new URL(path,root),"utf8").split("\n").filter(x=>!x.trimStart().startsWith("//")).join("\n"))}
function summary(line){console.log(line);if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,line+"\n")}
export function assertOldTraffic({admin,publicWorker,ceoAliases,preview,cron,protection}){
 for(const [data,expected] of [[admin,OLD[ADMIN]],[publicWorker,OLD[PUBLIC]]]){
  const list=data?.deployments?.[0]?.versions;
  need(list?.length===1&&list[0].version_id===expected&&list[0].percentage===100,"old Worker traffic changed");
 }
 need(ceoAliases.length===2&&ceoAliases.every(d=>d.id===OLD_CEO&&(d.projectId??d.project?.id)===CEO&&d.readyState==="READY"&&d.target==="production"),"old CEO aliases changed");
 need(preview.every(p=>p.enabled===true&&p.previews_enabled===false),"Worker preview/URL changed");
 need(cron[0]?.schedules?.length===1&&cron[0].schedules[0].cron==="*/5 * * * *"&&cron[1]?.schedules?.length===0,"old cron state changed");
 need(protection==="all_except_custom_domains"||protection==="all"||protection==="prod_deployment_urls_and_all_previews","staged CEO deployment URLs must be protected");
}
async function cli(){
 const mode=process.argv[2],env=process.env;
 const receipt=JSON.parse(readFileSync(new URL("backend/postgresql/db-cutover-release.json",root),"utf8"));
 if(mode==="--phase-only"){assertPendingStage(receipt,env);summary("FBMN pending cutover staging only");return;}
 const checkout=execFileSync("git",["rev-parse","HEAD"],{cwd:fileURLToPath(root),encoding:"utf8"}).trim();
 assertPendingStage(receipt,env,checkout);
 need(["--control-plane-preflight","--preflight","--stage-workers","--verify-ceo"].includes(mode),"unsupported operation");
 need(env.GH_TOKEN,"GitHub token missing");
 need(env.CLOUDFLARE_API_TOKEN,"GitHub secret CLOUDFLARE_API_TOKEN missing");
 need(env.VERCEL_TOKEN,"GitHub secret VERCEL_TOKEN missing");
 await verifyLiveStageCommand(env);
 const admin=config("backend/admin-api/wrangler.jsonc"),pub=config("backend/public-api/wrangler.jsonc");
 assertCandidateConfigs(admin,pub);
 if(mode!=="--control-plane-preflight")assertCeoBuildEnv("production",parseEnv(readFileSync(new URL(".vercel/.env.production.local",root),"utf8")));
 async function cf(label,path,body){
  const r=await requestStageControlPlane("Cloudflare "+label,CF+path,env.CLOUDFLARE_API_TOKEN,body);
  need(r?.success===true&&r.result!=null,"Cloudflare "+label+" rejected request");
  return r.result;
 }
 async function vercel(label,path){return requestStageControlPlane("Vercel "+label,V+path+TEAM,env.VERCEL_TOKEN);}
 async function main(){const r=await requestStageControlPlane("GitHub main","https://api.github.com/repos/"+DEV+"/git/ref/heads/main",env.GH_TOKEN);need(r.object?.sha===checkout,"main advanced");}
 const path=n=>"/workers/scripts/"+n;
 const workerLabel=n=>n===ADMIN?"Admin":"Public";
 async function oldTraffic(){
  await main();
  const state={
   admin:await cf("Admin deployments",path(ADMIN)+"/deployments"),publicWorker:await cf("Public deployments",path(PUBLIC)+"/deployments"),
   ceoAliases:[await vercel("CEO custom alias","/v13/deployments/ceo.fbmn.vn"),await vercel("CEO platform alias","/v13/deployments/fbmn-ceo.vercel.app")],
   preview:[await cf("Admin subdomain",path(ADMIN)+"/subdomain"),await cf("Public subdomain",path(PUBLIC)+"/subdomain")],
   cron:[await cf("Admin schedules",path(ADMIN)+"/schedules"),await cf("Public schedules",path(PUBLIC)+"/schedules")],
   protection:(await vercel("CEO project","/v9/projects/"+CEO)).ssoProtection?.deploymentType
  };
  assertOldTraffic(state);
  for(const [label,id,role,limit] of [["Admin","424c1a1470184416821817fc74d742f7","fbmn_admin_http_staging",5],["Public","69bb17ecf6d341e6821c01da6d77fe24","fbmn_p5_public_login",10],["CEO","ce187373580a4577ad65604dc4aa9bc0","fbmn_ceo_push_login",10]]){
   const h=await cf("Hyperdrive "+label,"/hyperdrive/configs/"+id);
   need(h.id===id&&h.origin?.database==="fbmn_live"&&h.origin.user===role&&h.origin.service_id==="01a23077-fdb9-7703-a753-bfc528ca6952"&&h.caching?.disabled===true&&h.origin_connection_limit===limit,"Hyperdrive drift");
  }
  // This is the last read before an upload. A deleted, edited or unavailable
  // Owner comment stops further work even if the workflow event is unchanged.
  await verifyLiveStageCommand(env);
 }
 async function verifyUnstagedWorkers(){
  const aLatest=(await cf("Admin versions",path(ADMIN)+"/versions")).items?.[0]?.id;
  const pLatest=(await cf("Public versions",path(PUBLIC)+"/versions")).items?.[0]?.id;
  need(aLatest===SECRET_STAGE&&pLatest===OLD[PUBLIC],"latest Worker version changed; inspect partial staging before any retry");
  const prior=await cf("Admin version detail","/workers/workers/"+ADMIN+"/versions/"+SECRET_STAGE);
  need(prior.id===SECRET_STAGE&&ADMIN_SECRETS.every(n=>prior.bindings?.filter(x=>x.name===n&&x.type==="secret_text").length===1),"dedicated immutable Admin secret source missing");
 }
 await oldTraffic();
 if(mode==="--control-plane-preflight"){
  await verifyUnstagedWorkers();
  await verifyLiveStageCommand(env);
  summary("FBMN CUTOVER CONTROL PLANE PREFLIGHT PASS (read-only; no build or upload yet)");return;
 }
 if(mode==="--preflight"){summary("FBMN CUTOVER STAGING PREFLIGHT PASS (old traffic intact; CEO environment valid)");return;}
 if(mode==="--verify-ceo"){
  const u=new URL(env.STAGED_CEO_URL||"");
  need(u.protocol==="https:"&&u.origin===env.STAGED_CEO_URL&&u.hostname.endsWith(".vercel.app")&&!["fbmn-ceo.vercel.app","fbmn-ceo-alibaba240185.vercel.app"].includes(u.hostname),"invalid staged deployment URL");
  const d=await vercel("staged CEO","/v13/deployments/"+u.hostname);
  need(d.id!==OLD_CEO&&/^dpl_[A-Za-z0-9]+$/.test(d.id||"")&&(d.projectId??d.project?.id)===CEO&&d.readyState==="READY"&&d.target==="production","staged CEO is not a distinct ready production build");
  need(d.url===u.hostname&&d.meta?.fbmnCutoverSha===checkout,"deployment hostname or staged commit mismatch");
  await oldTraffic();
  summary("FBMN_CUTOVER_CEO_STAGED="+d.id+" SHA="+checkout);
  summary("FBMN_CUTOVER_STAGE_ONLY_PASS (no active traffic switched)");
  return;
 }
 await verifyUnstagedWorkers();
 for(const [cfg,dir] of [[admin,".tmp-admin-worker-bundle/"],[pub,".tmp-worker-bundle/"]]){
  const folder=new URL(dir,root),entries=readdirSync(folder,{withFileTypes:true});
  const modules=entries.filter(x=>x.isFile()&&/\.(js|mjs)$/.test(x.name));
  need(modules.length===1&&entries.every(x=>x.isFile()&&(/\.(js|mjs|map)$/.test(x.name)||x.name==="README.md")),"unexpected dry-run bundle layout");
  const filename=modules[0].name,bytes=readFileSync(new URL(filename,folder));
  need(bytes.length>0&&bytes.length<1000000,"bundle size invalid");
  const request=workerVersionRequest(cfg,filename,bytes,checkout);
  await oldTraffic();
  const up=await cf(workerLabel(cfg.name)+" version upload",request.path,request.body);
  need(UUID.test(up.id||""),"missing staged version id");
  summary("FBMN_CUTOVER_VERSION_STAGED "+cfg.name+" "+up.id+" SHA256="+createHash("sha256").update(bytes).digest("hex")+" COMMIT="+checkout);
  const detail=await cf(workerLabel(cfg.name)+" version detail","/workers/workers/"+cfg.name+"/versions/"+up.id);
  need(detail.id===up.id&&detail.annotations?.["workers/tag"]==="fbmn-cutover-"+checkout&&
   detail.main_module===filename&&detail.compatibility_date===cfg.compatibility_date&&
   JSON.stringify([...(detail.compatibility_flags||[])].sort())===JSON.stringify([...cfg.compatibility_flags].sort()),
   "staged version metadata readback failed");
  assertStagedBindings(request.body.bindings,detail.bindings);
  await oldTraffic();
 }
 summary("FBMN_CUTOVER_WORKERS_STAGED (inactive versions only)");
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 cli().catch(e=>{console.error(String(e.message).startsWith("FBMN CUTOVER STAGE BLOCKED:")?e.message:"FBMN CUTOVER STAGE BLOCKED: invalid or missing input");process.exitCode=1;});
}
