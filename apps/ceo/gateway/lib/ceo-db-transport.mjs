import {operationBySql,validOperationParams,hydrateOperationResult} from "./ceo-db-catalog.mjs";
const TOKEN=/^[a-f0-9]{64}$/;
const limit=512*1024;
// Fixed trusted production Admin origin; do not send the CEO DB credential
// to a configurable arbitrary hostname or a rehearsal Worker.
const LIVE_ADMIN_ORIGIN="https://futurebook-mien-nam-admin-api-staging.fbmn-alibaba240185.workers.dev";
function exactOrigin(raw,pattern){
 try{const u=new URL(raw||"");
  return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&
   u.pathname==="/"&&!u.search&&!u.hash&&pattern.test(u.hostname)?u.origin:null;
 }catch{return null;}
}
export function ceoDbMode(env=process.env){
 const mode=env.FBMN_CEO_DB_TRANSPORT||"neon";
 if(mode==="neon")return "neon";
 if(mode==="maintenance")return null;
 if(mode==="hyperdrive-vps"){
  // Keep the old Neon URL intact for controlled rollback, never use it in
  // live VPS mode. Existing production provider credentials remain usable.
  if(env.VERCEL_ENV!=="production"||
     env.FBMN_ADMIN_API_BASE_URL?.replace(/\/$/,"")!==LIVE_ADMIN_ORIGIN||
     !TOKEN.test(env.FBMN_CEO_DB_OPS_TOKEN||"")||
     env.FBMN_CEO_ADMIN_REHEARSAL_TOKEN||env.FBMN_CEO_DB_OPS_URL)return null;
  return mode;
 }
 if(mode!=="hyperdrive-rehearsal")return null;
 // The production Gateway must never point at rehearsal. No live push/webhook,
 // OAuth completion or Ads mutation credentials in the rehearsal environment.
 if(!["preview","development"].includes(env.VERCEL_ENV)||
    !exactOrigin(env.FBMN_ADMIN_API_BASE_URL,/^fbmn-admin-http-rehearsal\.[a-z0-9-]+\.workers\.dev$/)||
    !exactOrigin(env.FBMN_CEO_DB_OPS_URL,/^fbmn-ceo-db-rehearsal\.[a-z0-9-]+\.workers\.dev$/)||
    !TOKEN.test(env.FBMN_CEO_DB_OPS_TOKEN||"")||
    !TOKEN.test(env.FBMN_CEO_ADMIN_REHEARSAL_TOKEN||"")||
    env.FBMN_CEO_DB_OPS_TOKEN===env.FBMN_CEO_ADMIN_REHEARSAL_TOKEN||
    new URL(env.FBMN_ADMIN_API_BASE_URL).hostname.split(".").slice(1).join(".")!==
      new URL(env.FBMN_CEO_DB_OPS_URL).hostname.split(".").slice(1).join(".")||
    env.FBMN_CEO_ADS_MUTATIONS_ENABLED==="1"||
    ["FBMN_CEO_PUSH_DATABASE_URL","FBMN_NEON_API_KEY","CRON_SECRET","RESEND_WEBHOOK_SECRET","RESEND_API_KEY","FBMN_CEO_VAPID_PRIVATE_KEY",
     "FBMN_CEO_GSC_OAUTH_CLIENT_SECRET","FBMN_CEO_ADS_OAUTH_CLIENT_SECRET",
     "FBMN_CEO_POSTHOG_PERSONAL_API_KEY","FBMN_CEO_PUBLIC_API_BASE_URL",
     "FBMN_CEO_ADS_LEGACY_DEVELOPER_TOKEN","FBMN_CEO_ADS_OAUTH_CLIENT_ID","FBMN_CEO_ADS_OAUTH_ENCRYPTION_KEY",
     "FBMN_CEO_GSC_OAUTH_CLIENT_ID","FBMN_CEO_GSC_OAUTH_ENCRYPTION_KEY","FBMN_CEO_GSC_SITE_URL",
     "FBMN_CEO_VAPID_PUBLIC_KEY"].some(k=>env[k]))
   return null;
 return mode;
}
// A production target must attest the exact database; absent headers and
// rehearsal/maintenance modes are never accepted by live cross-service calls.
export function ceoProductionDatabaseMatches(mode,database){
 return (mode==="neon"&&database==="neondb")||
        (mode==="hyperdrive-vps"&&database==="fbmn_live");
}
// The rehearsal secret is sent only server-to-server, only to the exact
// isolated Admin Worker. The real Neon JWT remains mandatory.
export function rehearsalCeoSessionRequest(jwt,env=process.env){
 if(ceoDbMode(env)!=="hyperdrive-rehearsal"||typeof jwt!=="string"||
    jwt.length>12000||!(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).test(jwt))return null;
 const origin=exactOrigin(env.FBMN_ADMIN_API_BASE_URL,/^fbmn-admin-http-rehearsal\.[a-z0-9-]+\.workers\.dev$/);
 // VPS rehearsal crosses Workers, Hyperdrive and PostgreSQL, including cold
 // connections and multiple sequential bounded DB calls. Keep a finite outer
 // deadline without increasing the existing production authentication budget.
 return {url:origin+"/v1/admin/ceo-session",timeoutMs:20_000,headers:{Authorization:"Bearer "+jwt,Accept:"application/json",
  "X-FBMN-Rehearsal-Token":env.FBMN_CEO_ADMIN_REHEARSAL_TOKEN}};
}
export function createRehearsalCeoDb(env=process.env,fetcher=fetch){
 if(ceoDbMode(env)!=="hyperdrive-rehearsal")throw Error("push_not_configured");
 const origin=exactOrigin(env.FBMN_CEO_DB_OPS_URL,/^fbmn-ceo-db-rehearsal\.[a-z0-9-]+\.workers\.dev$/);
 return createRemoteCeoDb(origin,env.FBMN_CEO_DB_OPS_TOKEN,"rehearsal",fetcher);
}
export function createLiveCeoDb(env=process.env,fetcher=fetch){
 if(ceoDbMode(env)!=="hyperdrive-vps")throw Error("push_not_configured");
 return createRemoteCeoDb(LIVE_ADMIN_ORIGIN,env.FBMN_CEO_DB_OPS_TOKEN,"live",fetcher);
}
function createRemoteCeoDb(origin,token,target,fetcher){
 return {async query(sql,values=[]){
   const op=operationBySql(sql);
   // BEGIN/COMMIT/ROLLBACK, advisory locks, and any unreviewed SQL fail BEFORE
   // network access. The current approval route uses an atomic INSERT claim.
   const params=values.map(v=>v instanceof Date?v.toISOString():v);
   if(!validOperationParams(op,params))throw Error("ceo_db_operation_not_supported");
   const body=JSON.stringify({operation:op.id,params});
   if(new TextEncoder().encode(body).length>limit)throw Error("ceo_db_request_too_large");
   let response;
   try{
    response=await fetcher(origin+"/v1/ceo/db",{
      method:"POST",cache:"no-store",redirect:"error",
      headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json"},
      body,signal:AbortSignal.timeout(18000)
    });
   }catch{throw Error("ceo_db_unavailable");}
   if(!response.ok||!response.headers.get("content-type")?.startsWith("application/json"))
     throw Error("ceo_db_unavailable");
   const raw=await response.text();
   if(new TextEncoder().encode(raw).length>limit)throw Error("ceo_db_unavailable");
   let value;
   try{value=JSON.parse(raw);}catch{throw Error("ceo_db_unavailable");}
   if(value?.target!==target||value.operation!==op.id||value.ok!==true)
     throw Error("ceo_db_unavailable");
   return hydrateOperationResult(op,value.result);
 }};
}
