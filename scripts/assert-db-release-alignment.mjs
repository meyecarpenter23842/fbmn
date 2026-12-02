import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {parseEnv} from "node:util";
import {ceoDbMode} from "../apps/ceo/gateway/lib/ceo-db-transport.mjs";

const root=new URL("../",import.meta.url);
const receiptPath=new URL("backend/postgresql/db-cutover-release.json",root);
const CF="https://api.cloudflare.com/client/v4/accounts/b6ea0f0aebc80950df1b4768c430c8df";
const VC="https://api.vercel.com/v13/deployments/";
const team="?teamId=team_hUFtVIsg2fKzwGlfi2Lrw1du";
const project="prj_aR7k1l9K9CRhIE7Ao1yAaIKnL26B";
const ADMIN="futurebook-mien-nam-admin-api-staging";
const PUBLIC="futurebook-mien-nam-public-api-staging";
const hyperdrives=[
 ["424c1a1470184416821817fc74d742f7","fbmn_admin_http_staging",5],
 ["69bb17ecf6d341e6821c01da6d77fe24","fbmn_p5_public_login",10],
 ["ce187373580a4577ad65604dc4aa9bc0","fbmn_ceo_push_login",10]
];
const vpc="01a23077-fdb9-7703-a753-bfc528ca6952";
const sha=/^[a-f0-9]{40}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function need(ok,message){if(!ok)throw new Error("FBMN DB RELEASE BLOCKED: "+message);}
export function assertReviewedReceipt(r){
 need(r?.phase==="verified","coordinated VPS cutover is pending; independent releases are disabled");
 need(r.database==="fbmn_live"&&r.ceoTransport==="hyperdrive-vps"&&
  r.sourceBusinessWritersFenced===true&&r.finalParity===true&&r.runtimeIdentityAccepted===true,
  "incomplete cutover acceptance");
 need(sha.test(r.releaseSha||"")&&uuid.test(r.adminVersion||"")&&uuid.test(r.publicVersion||"")&&
  /^dpl_[A-Za-z0-9]+$/.test(r.ceoDeployment||"")&&
  /^https:\/\/github\.com\/meyecarpenter23842\/fbmn\/pull\/[1-9][0-9]*#issuecomment-[1-9][0-9]*$/.test(r.evidenceUrl||""),
  "missing exact runtime acceptance evidence");
 return r;
}
function getConfig(path){
 return JSON.parse(readFileSync(new URL(path,root),"utf8").split("\n")
  .filter(line=>!line.trimStart().startsWith("//")).join("\n"));
}
export function assertCandidateConfigs(admin,pub){
 need(admin?.name===ADMIN&&pub?.name===PUBLIC&&admin?.vars?.EXPECTED_DB_NAME==="fbmn_live"&&
  pub?.vars?.EXPECTED_DB_NAME==="fbmn_live"&&
  admin.vars.EXPECTED_ADMIN_DB_ROLE===hyperdrives[0][1]&&pub.vars.EXPECTED_DB_ROLE===hyperdrives[1][1],
  "candidate Worker configuration is not the reviewed live target");
 const binds=(cfg,expected)=>Array.isArray(cfg.hyperdrive)&&cfg.hyperdrive.length===expected.length&&
  expected.every(([name,id])=>cfg.hyperdrive.filter(x=>x.binding===name&&x.id===id).length===1);
 need(binds(admin,[["ADMIN_HYPERDRIVE",hyperdrives[0][0]],["CEO_HYPERDRIVE",hyperdrives[2][0]]])&&
  binds(pub,[["HYPERDRIVE",hyperdrives[1][0]]]),"candidate Hyperdrive binding mismatch");
 need(admin.preview_urls===false&&pub.preview_urls===false&&
  pub.services?.some(x=>x.binding==="CHATBOT_GATEWAY"&&x.service===ADMIN&&x.entrypoint==="ChatbotGateway"),
  "candidate preview or chatbot binding mismatch");
}
export function assertCeoBuildEnv(target,vars){
 const mode=ceoDbMode({...vars,VERCEL_ENV:target});
 need((target==="production"&&mode==="hyperdrive-vps")||
  (target==="preview"&&mode==="hyperdrive-rehearsal"),
  "CEO build must use the explicit live transport or an isolated rehearsal preview");
}
export async function assertReleaseAligned(receipt,env,checkout,fetcher=fetch){
 assertReviewedReceipt(receipt);
 const repo=env.GITHUB_REPOSITORY;
 const expected=env.FBMN_RELEASE_SHA;
 need(["meyecarpenter23842/fbmn","alibaba240185/fbmn"].includes(repo)&&env.GITHUB_RUN_ATTEMPT==="1"&&
  sha.test(expected||"")&&checkout===expected,"not a fresh approved main checkout");
 need(env.GH_TOKEN&&env.CLOUDFLARE_API_TOKEN&&env.VERCEL_TOKEN,"required release verification credentials are missing");
 async function read(url,token,label){
  try{
   const res=await fetcher(url,{method:"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json"},
    cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
   if(!res.ok)throw Error("not ok");
   return await res.json();
  }catch{throw Error("FBMN DB RELEASE BLOCKED: "+label+" verification unavailable");}
 }
 async function cf(path){
  const data=await read(CF+path,env.CLOUDFLARE_API_TOKEN,"Cloudflare");
  need(data.success===true&&data.result!=null,"Cloudflare rejected verification");
  return data.result;
 }
 async function main(){
  const data=await read("https://api.github.com/repos/"+repo+"/git/ref/heads/main",env.GH_TOKEN,"GitHub main");
  need(data.object?.sha===expected,"main advanced; refuse stale release");
 }
 async function active(name,version){
  const result=await cf("/workers/scripts/"+name+"/deployments");
  const d=result.deployments?.[0];
  need(d?.versions?.length===1&&d.versions[0].percentage===100&&d.versions[0].version_id===version,
   "active Worker version differs from reviewed runtime evidence: "+name);
 }
 async function bindings(name,version){
  await active(name,version);
  const data=await cf("/workers/scripts/"+name+"/versions/"+version);
  need(data.id===version&&Array.isArray(data.resources?.bindings),"immutable Worker version unavailable");
  return data.resources.bindings;
 }
 function one(list,name,type,valueKey,value){
  return list.filter(x=>x.name===name).length===1&&list.some(x=>x.name===name&&x.type===type&&
   (valueKey===null||x[valueKey]===value));
 }
 async function ceo(){
  for(const alias of ["ceo.fbmn.vn","fbmn-ceo.vercel.app"]){
   const d=await read(VC+alias+team,env.VERCEL_TOKEN,"CEO production alias");
   need(d.id===receipt.ceoDeployment&&d.projectId===project&&d.readyState==="READY"&&d.target==="production",
    "CEO production alias differs from reviewed runtime evidence");
  }
 }
 await main();
 const a=await bindings(ADMIN,receipt.adminVersion),p=await bindings(PUBLIC,receipt.publicVersion);
 need(one(a,"EXPECTED_DB_NAME","plain_text","text","fbmn_live")&&
  one(a,"EXPECTED_ADMIN_DB_ROLE","plain_text","text",hyperdrives[0][1])&&
  one(a,"ADMIN_HYPERDRIVE","hyperdrive","id",hyperdrives[0][0])&&
  one(a,"CEO_HYPERDRIVE","hyperdrive","id",hyperdrives[2][0])&&
  one(a,"FBMN_CEO_DB_OPS_TOKEN","secret_text",null,null)&&
  a.filter(x=>x.type==="hyperdrive").length===2,"Admin or CEO active bindings are not live");
 need(one(p,"EXPECTED_DB_NAME","plain_text","text","fbmn_live")&&
  one(p,"EXPECTED_DB_ROLE","plain_text","text",hyperdrives[1][1])&&
  one(p,"HYPERDRIVE","hyperdrive","id",hyperdrives[1][0])&&
  one(p,"CHATBOT_GATEWAY","service","service",ADMIN)&&
  p.some(x=>x.name==="CHATBOT_GATEWAY"&&x.entrypoint==="ChatbotGateway")&&
  p.filter(x=>x.type==="hyperdrive").length===1,"Public active bindings are not live");
 for(const [id,role,limit] of hyperdrives){
  const h=await cf("/hyperdrive/configs/"+id);
  need(h.id===id&&h.origin?.database==="fbmn_live"&&h.origin.user===role&&h.origin.service_id===vpc&&
   h.caching?.disabled===true&&h.origin_connection_limit===limit,"Hyperdrive target/role/settings drift");
 }
 await ceo();
 // Recheck exact active IDs and main after the slower reads. This is an
 // interlock, not a replacement for draining all writers and release jobs
 // during the coordinated cutover, or for the runtime SQL acceptance itself.
 await active(ADMIN,receipt.adminVersion);
 await active(PUBLIC,receipt.publicVersion);
 await ceo();
 await main();
}
async function cli(){
 const receipt=assertReviewedReceipt(JSON.parse(readFileSync(receiptPath,"utf8")));
 if(process.argv[2]==="--phase-only"){console.log("FBMN reviewed cutover receipt present");return;}
 need(["worker","web","admin","ceo"].includes(process.argv[2]),"unsupported release target");
 assertCandidateConfigs(getConfig("backend/admin-api/wrangler.jsonc"),getConfig("backend/public-api/wrangler.jsonc"));
 if(process.argv[2]==="ceo"){
  const target=process.env.DEPLOY_TARGET;
  need(["production","preview"].includes(target),"unsupported CEO build target");
  // Parse the pulled file, not inherited shell overrides; never print values.
  const vars=parseEnv(readFileSync(new URL(".vercel/.env."+target+".local",root),"utf8"));
  assertCeoBuildEnv(target,vars);
 }
 const checkout=execFileSync("git",["rev-parse","HEAD"],{cwd:fileURLToPath(root),encoding:"utf8"}).trim();
 await assertReleaseAligned(receipt,process.env,checkout);
 console.log("FBMN DB RELEASE ALIGNMENT PASS (exact reviewed active versions)");
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 cli().catch(error=>{console.error(error.message.startsWith("FBMN DB RELEASE BLOCKED:")?
  error.message:"FBMN DB RELEASE BLOCKED: missing or invalid verification input");process.exitCode=1;});
}
