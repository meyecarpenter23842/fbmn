// Direct Neon is a legacy/rollback path only. Verify live provider metadata
// before acquiring a client; do not allow URI query parameters to override TLS,
// host, user, database, or the role guard.
import {resolveNeonAuthProduction} from "./neon-production-metadata.mjs";
const ROLE="fbmn_ceo_push_login",DB="neondb";
const DIRECT=/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/;
export function parseCeoNeonConnection(raw){
 try{
  const u=new URL(raw||"");
  if(!["postgres:","postgresql:"].includes(u.protocol)||
     !DIRECT.test(u.hostname)||u.hostname.split(".")[0].endsWith("-pooler")||
     (u.port!==""&&u.port!=="5432")||u.pathname!=="/"+DB||u.hash||
     decodeURIComponent(u.username)!==ROLE||!u.password)return null;
  const password=decodeURIComponent(u.password);
  if(!password||password.includes("\0"))return null;
  const seen=new Set();
  for(const [k,v] of u.searchParams){
   if(seen.has(k))return null;
   seen.add(k);
   // Accept the ordinary Neon URI flags, but build pg config ourselves.
   if(k==="sslmode"&&["require","verify-ca","verify-full"].includes(v))continue;
   if(k==="channel_binding"&&["require","prefer"].includes(v))continue;
   return null;
  }
  return {host:u.hostname,port:5432,database:DB,user:ROLE,password,
   ssl:{rejectUnauthorized:true,servername:u.hostname},
   enableChannelBinding:true};
 }catch{return null;}
}
export function ceoNeonConfigured(env=process.env){
 return !!parseCeoNeonConnection(env.FBMN_CEO_PUSH_DATABASE_URL)&&
  typeof env.FBMN_NEON_API_KEY==="string"&&!!env.FBMN_NEON_API_KEY.trim();
}
export async function withVerifiedCeoNeonClient({
 env=process.env,resolveProduction=resolveNeonAuthProduction,acquireClient,run
}){
 const config=parseCeoNeonConnection(env.FBMN_CEO_PUSH_DATABASE_URL);
 if(!config||!ceoNeonConfigured(env))throw Error("push_not_configured");
 let metadata;
 try{
  metadata=await resolveProduction({apiKey:env.FBMN_NEON_API_KEY,signal:AbortSignal.timeout(6000)});
 }catch{throw Error("ceo_db_unavailable");}
 if(metadata?.project_id!=="lively-paper-20200386"||
    !/^br-[a-z0-9-]+$/.test(metadata.branch_id??"")||
    !/^ep-[a-z0-9-]+$/.test(metadata.endpoint_id??"")||
    metadata.host!==config.host||metadata.endpoint_id!==config.host.split(".")[0])
   throw Error("ceo_db_unavailable");
 let client;
 try{
  client=await acquireClient(config);
 }catch{throw Error("ceo_db_unavailable");}
 try{
  let identity;
  try{
   identity=await client.query("SELECT current_database() AS db,current_user AS role,session_user AS login");
  }catch{throw Error("ceo_db_unavailable");}
  const row=identity.rows?.[0];
  if(identity.rows?.length!==1||row?.db!==DB||row.role!==ROLE||row.login!==ROLE)
   throw Error("ceo_db_unavailable");
  // Same acquired connection, only after actual identity is proven.
  return await run(client);
 }finally{client.release();}
}
