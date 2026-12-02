import {timingSafeEqual} from "node:crypto";
import {operationById,validOperationParams,serializeOperationResult} from "../../apps/ceo/gateway/lib/ceo-db-catalog.mjs";
const TOKEN=/^[a-f0-9]{64}$/,LIMIT=512*1024;
const headers={"Content-Type":"application/json; charset=utf-8","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const fail=(status,code)=>new Response(JSON.stringify({ok:false,code}),{status,headers});
function authorized(raw,expected){
 if(typeof expected!=="string"||!TOKEN.test(expected)||!raw?.startsWith("Bearer "))return false;
 const token=raw.slice(7);
 return TOKEN.test(token)&&timingSafeEqual(Buffer.from(token,"hex"),Buffer.from(expected,"hex"));
}
async function boundedBody(request){
 const stated=request.headers.get("Content-Length");
 if(stated!==null&&(!/^\d+$/.test(stated)||Number(stated)>LIMIT))throw Error("Body too large");
 if(!request.body)throw Error("Missing body");
 const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
 let size=0,raw="";
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>LIMIT)throw Error("Body too large");
   raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
 }finally{await reader.cancel().catch(()=>{});}
 return JSON.parse(raw);
}
export function createCeoRehearsalWorker({createClient}){
 return createCeoDbWorker({createClient,target:"rehearsal",database:"fbmn_rehearsal"});
}
// Only the production Admin entrypoint can construct this fixed-target handler.
export function createCeoLiveWorker({createClient}){
 return createCeoDbWorker({createClient,target:"live",database:"fbmn_live"});
}
function createCeoDbWorker({createClient,target,database}){
 return {async fetch(request,env){
  const u=new URL(request.url);
  if(request.method!=="POST"||u.pathname!=="/v1/ceo/db"||u.search)return fail(404,"not_found");
  if(target==="live"&&(env?.EXPECTED_DB_NAME!=="fbmn_live"||request.headers.has("Origin")))return fail(503,"not_configured");
  if(typeof env?.FBMN_CEO_DB_OPS_TOKEN!=="string"||!TOKEN.test(env.FBMN_CEO_DB_OPS_TOKEN)||
     !env.CEO_HYPERDRIVE?.connectionString||typeof env.CEO_RATE_LIMITER?.limit!=="function")
    return fail(503,"not_configured");
  if(!authorized(request.headers.get("Authorization"),env.FBMN_CEO_DB_OPS_TOKEN))return fail(401,"unauthorized");
  if(request.headers.get("Content-Type")?.split(";")[0]!=="application/json")return fail(415,"invalid_content_type");
  let payload;
  try{payload=await boundedBody(request);}catch{return fail(400,"invalid_body");}
  if(!payload||typeof payload!=="object"||Array.isArray(payload)||
     Object.keys(payload).length!==2||!Object.hasOwn(payload,"operation")||!Object.hasOwn(payload,"params"))
    return fail(400,"invalid_operation");
  const op=operationById(payload.operation);
  if(!validOperationParams(op,payload.params))return fail(400,"invalid_operation");
  try{const limited=await env.CEO_RATE_LIMITER.limit({key:target==="live"?"ceo-live":"ceo-rehearsal"});if(limited?.success!==true)return fail(429,"rate_limited");}
  catch{return fail(503,"not_configured");}
  let db,transaction=false;
  try{
   db=createClient({connectionString:env.CEO_HYPERDRIVE.connectionString,
    connectionTimeoutMillis:3500,statement_timeout:12000,query_timeout:14000});
   await db.connect();
   await db.query("BEGIN");transaction=true;
   await db.query("SET LOCAL statement_timeout = '12000ms'");
   await db.query("SET LOCAL lock_timeout = '1000ms'");
   const identity=await db.query("SELECT current_user AS role,current_database() AS db,session_user AS login");
   if(identity.rows.length!==1||identity.rows[0].role!=="fbmn_ceo_push_login"||
      identity.rows[0].login!=="fbmn_ceo_push_login"||identity.rows[0].db!==database)
     throw Error("Wrong DB identity");
   const result=serializeOperationResult(op,await db.query(op.remoteSql,payload.params));
   const body=JSON.stringify({ok:true,target,operation:op.id,result});
   if(new TextEncoder().encode(body).length>LIMIT)throw Error("Oversized result");
   await db.query("COMMIT");transaction=false;
   return new Response(body,{status:200,headers});
  }catch{return fail(503,"ceo_db_unavailable");}
  finally{
   if(transaction)await db.query("ROLLBACK").catch(()=>{});
   if(db)await Promise.resolve().then(()=>db.end()).catch(()=>{});
  }
 }};
}
