import {timingSafeEqual} from "node:crypto";
import {runOpsDbCheck} from "./ops-db-probe.mjs";
import {OPS_CHECKS,sanitizeOpsReport} from "./ops-report.mjs";
const tokenPattern = /^[a-f0-9]{64}$/;
const headers = {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const failure = (code,status) => new Response(JSON.stringify({ok:false,code}),{status,headers});
function validToken(value, expected) {
  return typeof expected === "string" && tokenPattern.test(expected) &&
    typeof value === "string" && tokenPattern.test(value) &&
    timingSafeEqual(Buffer.from(value,"hex"),Buffer.from(expected,"hex"));
}
export function createOpsWorker({createClient,target="rehearsal"}) {
  if(!["rehearsal","production"].includes(target))throw Error("Unsupported diagnostic target");
  return {async fetch(request,env) {
    const url = new URL(request.url);
    const check = url.pathname.slice("/v1/db/".length);
    if (request.method !== "GET" || url.search || url.pathname !== "/v1/db/"+check ||
        !OPS_CHECKS.includes(check)) return failure("not_found",404);
    if (typeof env?.FBMN_DB_OPS_TOKEN !== "string" || !tokenPattern.test(env.FBMN_DB_OPS_TOKEN))
      return failure("not_configured",503);
    const authorization = request.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ") || !validToken(authorization.slice(7),env.FBMN_DB_OPS_TOKEN))
      return failure("unauthorized",401);
    if (!env.OPS_HYPERDRIVE?.connectionString || typeof env.OPS_RATE_LIMITER?.limit !== "function")
      return failure("not_configured",503);
    try {
      const limited = await env.OPS_RATE_LIMITER.limit({key:target+"-ops"});
      if (limited?.success !== true) return failure("rate_limited",429);
    } catch { return failure("not_configured",503); }
    let client;
    try {
      client = createClient({
        connectionString:env.OPS_HYPERDRIVE.connectionString,
        connectionTimeoutMillis:3500,query_timeout:5000,statement_timeout:4000,
      });
      await client.connect();
      const report = sanitizeOpsReport(await runOpsDbCheck(client,check,target),check,target);
      return new Response(JSON.stringify({ok:true,report}),{status:200,headers});
    } catch {
      return failure("db_check_failed",503);
    } finally {
      if (client) await Promise.resolve().then(()=>client.end()).catch(()=>{});
    }
  }};
}
