// Rehearsal ONLY. Reuse the application handlers; return aggregate evidence,
// never business rows, credentials, staff identities or raw driver errors.
import {timingSafeEqual} from "node:crypto";
import {PERMISSION_KEYS} from "../admin-api/user-permissions.mjs";
const TOKEN=/^[0-9a-f]{64}$/;
const HEADERS={"Content-Type":"application/json; charset=utf-8","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:HEADERS});
const fail=(status,code)=>reply(status,{ok:false,target:"rehearsal",code});
const TARGETS=Object.freeze({
 admin:{role:"fbmn_admin_http_staging",paths:new Set(["/v1/admin/session","/v1/admin/ceo-session","/v1/admin/users","/v1/admin/channels","/v1/admin/pricing-capability"])},
 public:{role:"fbmn_p5_public_login",paths:new Set(["/v1/public/catalog","/v1/public/cms"])}
});
const AUDIT="INSERT INTO fbmn_admin.audit_events (auth_subject, action, outcome) VALUES ($1, $2, $3)";
const IDENTITY="SELECT current_database() AS db,current_user AS role,session_user AS login";
function authorized(value,expected){
 return typeof expected==="string"&&TOKEN.test(expected)&&typeof value==="string"&&TOKEN.test(value)&&
  timingSafeEqual(Buffer.from(value,"hex"),Buffer.from(expected,"hex"));
}
function count(v){if(!Array.isArray(v))throw Error("Invalid result");return v.length;}
function summarize(path,body){
 const d=body?.data;
 switch(path){
 case "/v1/admin/session":
  if(!["viewer","editor","publisher","pricing","admin","ceo","owner"].includes(d?.role)||typeof d.adminAccess!=="boolean")throw Error("Invalid session");
  return {role:d.role,channels:count(d.channels),permissions:count(d.permissions),adminAccess:d.adminAccess};
 case "/v1/admin/ceo-session":
  // Separate protected server-to-server contract for the CEO Gateway.
  // Do not promote a count to permissions or return identity/business rows.
  if(!["viewer","editor","publisher","pricing","admin","ceo","owner"].includes(d?.role)||
     !Array.isArray(d.permissions)||d.permissions.length>PERMISSION_KEYS.size||
     d.permissions.some(p=>typeof p!=="string"||!PERMISSION_KEYS.has(p))||
     new Set(d.permissions).size!==d.permissions.length)throw Error("Invalid CEO session");
  return {role:d.role,permissions:d.permissions};
 case "/v1/admin/users":return {staff:count(d?.users)};
 case "/v1/admin/channels":return {channels:count(d)};
 case "/v1/admin/pricing-capability":
  if(d?.allowed!==true)throw Error("Invalid capability");
  return {allowed:true};
 case "/v1/public/cms":return {items:count(d?.items)};
 case "/v1/public/catalog":{
  const categories=count(d?.categories),products=count(d?.products),total=body?.pagination?.total;
  if(!Number.isSafeInteger(total)||total<products)throw Error("Invalid pagination");
  let variants=0;
  for(const p of d.products){
   count(p?.variants);
   for(const v of p.variants){
    if(typeof v.sku!=="string"||!v.sku.length||
       (v.price!==null&&(v.price?.kind!=="retail"||v.price.currency!=="VND"||
        !Number.isSafeInteger(v.price.amountVnd)||v.price.amountVnd<0)))throw Error("Invalid public SKU");
    variants++;
   }
  }
  return {categories,products,total,variants,skuStrings:true,retailOnly:true};
 }
 default:throw Error("Unknown route");
 }
}
// The only env keys passed to real application code are the reviewed DB,
// Auth and rate-limit settings. No R2, providers, push, RPC or intake secrets.
function applicationEnv(target,e){
 if(target==="admin")return {
  ADMIN_HYPERDRIVE:e.ADMIN_HYPERDRIVE,ADMIN_RATE_LIMITER:e.ADMIN_RATE_LIMITER,
  EXPECTED_ADMIN_DB_ROLE:TARGETS.admin.role,EXPECTED_DB_NAME:"fbmn_rehearsal",ADMIN_ALLOWED_ORIGINS:"https://fbmn-rehearsal.invalid",
  NEON_AUTH_JWKS_URL:e.NEON_AUTH_JWKS_URL,NEON_AUTH_ISSUER:e.NEON_AUTH_ISSUER,
  NEON_AUTH_AUDIENCE:e.NEON_AUTH_AUDIENCE
 };
 return {HYPERDRIVE:e.HYPERDRIVE,RATE_LIMITER:e.RATE_LIMITER,
  EXPECTED_DB_ROLE:TARGETS.public.role,EXPECTED_DB_NAME:"fbmn_rehearsal",PUBLIC_ALLOWED_ORIGINS:"https://fbmn-rehearsal.invalid",
  PUBLIC_P5_ENABLED:"true",PUBLIC_CMS_ENABLED:"true"};
}
export function createRehearsalHttpWorker({target,createClient,createApplication}){
 const spec=TARGETS[target];
 if(!spec||typeof createClient!=="function"||typeof createApplication!=="function")throw Error("Invalid rehearsal target");
 return {async fetch(request,env){
  const url=new URL(request.url);
  if(request.method!=="GET"||url.search||!spec.paths.has(url.pathname))return fail(404,"not_found");
  if(typeof env?.FBMN_REHEARSAL_HTTP_TOKEN!=="string"||!TOKEN.test(env.FBMN_REHEARSAL_HTTP_TOKEN))return fail(503,"not_configured");
  if(!authorized(request.headers.get("X-FBMN-Rehearsal-Token"),env.FBMN_REHEARSAL_HTTP_TOKEN))return fail(401,"unauthorized");
  // Server-side smoke only, not a browser preview or production endpoint.
  if(request.headers.has("Origin"))return fail(403,"origin_forbidden");
  let checked=0,completed=0,failed=false;
  const guardedClient=opts=>{
   const c=createClient(opts);let transaction=false,verified=false;
   return {
    async connect(){
     try{
      await c.connect();
      await c.query(target==="public"?"BEGIN READ ONLY":"BEGIN");transaction=true;
      await c.query("SET LOCAL statement_timeout = '3500ms'");
      await c.query("SET LOCAL lock_timeout = '1000ms'");
      const result=await c.query(IDENTITY),id=result.rows?.[0];
      if(result.rows?.length!==1||id.db!=="fbmn_rehearsal"||id.role!==spec.role||id.login!==spec.role)throw Error("Wrong DB identity");
      verified=true;checked++;
     }catch(e){failed=true;throw e;}
    },
    async query(sql,...args){
     if(!verified||typeof sql!=="string"||(!/^SELECT\b/.test(sql)&&!(target==="admin"&&sql===AUDIT))){
      failed=true;throw Error("Unapproved rehearsal query");
     }
     try{return await c.query(sql,...args);}catch(e){failed=true;throw e;}
    },
    async end(){
     try{if(transaction)await c.query("ROLLBACK");}
     catch(e){failed=true;throw e;}
     finally{try{await c.end();}catch(e){failed=true;throw e;}}
     if(verified)completed++;
    }
   };
  };
  try{
   const app=createApplication(guardedClient);
   const headers=new Headers();
   for(const key of ["Authorization","CF-Connecting-IP"]){
    const value=request.headers.get(key);if(value!==null)headers.set(key,value);
   }
   const applicationUrl=new URL(request.url);
   if(target==="admin"&&url.pathname==="/v1/admin/ceo-session")applicationUrl.pathname="/v1/admin/session";
   const response=await app.fetch(new Request(applicationUrl,{method:"GET",headers}),applicationEnv(target,env));
   if(failed||response.status===200&&(checked===0||checked!==completed))return fail(503,"db_check_failed");
   if(response.status!==200){
    const status=[400,401,403,404,405,429,503].includes(response.status)?response.status:503;
    return fail(status,"application_rejected");
   }
   const summary=summarize(url.pathname,await response.json());
   if(target==="admin"&&url.pathname==="/v1/admin/ceo-session")
    return reply(200,{ok:true,target:"rehearsal",application:target,route:url.pathname,data:summary});
   return reply(200,{ok:true,target:"rehearsal",application:target,route:url.pathname,summary});
  }catch{return fail(503,"rehearsal_unavailable");}
 }};
}
