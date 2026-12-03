/** Trusted default-branch Issue #131 diagnostic runner. Never runs SQL on runner. */
import {readFileSync,appendFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {authorizeOpsComment,verifyLiveOpsComment} from "./authorize-ops-comment.mjs";
import {sanitizeOpsReport} from "../backend/admin-api/ops-report.mjs";

const ORIGINS=Object.freeze({
  rehearsal:"https://fbmn-db-ops-rehearsal.fbmn-alibaba240185.workers.dev",
  production:"https://fbmn-db-ops-live.fbmn-alibaba240185.workers.dev",
});
function expectedTarget(env) {
  const target=env.FBMN_OPS_DB_TARGET??"rehearsal";
  if(!Object.hasOwn(ORIGINS,target))throw Error("Unexpected diagnostic target");
  if(target==="production"&&env.FBMN_OPS_LIVE_READ_ENABLED!=="true")
    throw Error("Live diagnostics are not enabled");
  return target;
}
export async function currentIntent(env,event,fetcher=fetch) {
  if (env.GITHUB_RUN_ATTEMPT !== "1") throw Error("Rerun denied; submit a fresh Issue comment");
  const intent = await authorizeOpsComment(event,env.GITHUB_REPOSITORY,env.GH_TOKEN,fetcher);
  const target=expectedTarget(env);
  if (intent.kind !== "db-read" || intent.target !== target)
    throw Error("Unexpected diagnostic command or target");
  const response = await fetcher(
    "https://api.github.com/repos/"+env.GITHUB_REPOSITORY+"/git/ref/heads/main",
    {headers:{Authorization:"Bearer "+env.GH_TOKEN,Accept:"application/vnd.github+json"},
      redirect:"error",signal:AbortSignal.timeout(10000)}
  );
  if (!response.ok || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || "") ||
      (await response.json()).object?.sha !== env.GITHUB_SHA)
    throw Error("Trusted main changed; submit a new command");
  await verifyLiveOpsComment(event,env.GITHUB_REPOSITORY,env.GH_TOKEN,fetcher);
  return intent;
}
export async function fetchOpsReport(env,check,fetcher=fetch) {
  const target=expectedTarget(env);
  let url;
  try {url=new URL(env.FBMN_DB_OPS_URL);} catch {throw Error("Missing or invalid FBMN_DB_OPS_URL");}
  if (url.origin !== ORIGINS[target] || url.username || url.password || url.port ||
      url.pathname !== "/" || url.search || url.hash)
    throw Error("Unexpected diagnostic Worker origin");
  if (!/^[a-f0-9]{64}$/.test(env.FBMN_DB_OPS_TOKEN || ""))
    throw Error("Missing or invalid FBMN_DB_OPS_TOKEN");
  if (!["health","schema","counts","activity","session"].includes(check))
    throw Error("Unsupported diagnostic check");
  let response;
  try {
    response = await fetcher(new URL("/v1/db/"+check,url),{
      headers:{Authorization:"Bearer "+env.FBMN_DB_OPS_TOKEN},
      redirect:"error",signal:AbortSignal.timeout(15000)
    });
  } catch {throw Error("Diagnostic Worker unreachable");}
  if (!response.ok) throw Error("Diagnostic Worker HTTP "+response.status);
  if (!response.headers.get("Content-Type")?.startsWith("application/json"))
    throw Error("Unexpected diagnostic response type");
  const text = await response.text();
  if (text.length > 8192) throw Error("Diagnostic response too large");
  let payload;
  try {payload=JSON.parse(text);} catch {throw Error("Invalid diagnostic JSON");}
  if (payload?.ok !== true) throw Error("Diagnostic Worker rejected check");
  return sanitizeOpsReport(payload.report,check,target);
}
async function run(env,mode) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,"utf8"));
  const intent = await currentIntent(env,event);
  if (mode === "authorize") {
    appendFileSync(env.GITHUB_OUTPUT,"check="+intent.check+"\n");
    console.log("Authorized "+intent.target+" diagnostic: "+intent.check);
    return;
  }
  if (mode !== "probe" || env.EXPECTED_CHECK !== intent.check)
    throw Error("Unexpected diagnostic mode or command changed");
  const report = await fetchOpsReport(env,intent.check);
  appendFileSync(env.GITHUB_STEP_SUMMARY,"## FBMN DB "+intent.target+": "+intent.check+"\n\n"+
    "Latency: "+report.latency_ms+" ms\n\n"+report.rows.map(row=>
      Object.entries(row).map(([key,value])=>key+": "+String(value)).join(" | ")
    ).join("\n\n")+"\n");
  console.log(intent.target+" diagnostic succeeded");
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {await run(process.env,process.argv[2]);}
  catch {console.error("FBMN OPS failed (authorization, configuration, connectivity or diagnostic error). No raw data logged.");process.exitCode=1;}
}
