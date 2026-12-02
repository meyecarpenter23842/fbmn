// Read-only deployment preflight, not a runtime fallback or a deployment command.
// Resolve the actual Better Auth integration on the verified primary/default branch.
// Never print the API key, tokens, or raw API response.
import {pathToFileURL} from "node:url";
import {resolveNeonAuthProduction} from "./resolve-neon-auth-production.mjs";
export function rehearsalAuthBindings(production,auth){
 if(production?.project_id!=="lively-paper-20200386"||
    !/^br-[a-z0-9-]+$/.test(production.branch_id??"")||
    !/^ep-[a-z0-9-]+$/.test(production.endpoint_id??"")||
    auth?.branch_id!==production.branch_id||auth.auth_provider!=="better_auth"||
    auth.db_name!=="neondb"||typeof auth.base_url!=="string"||
    typeof auth.jwks_url!=="string")throw Error("Unverified production Auth integration");
 const base=new URL(auth.base_url);
 if(base.protocol!=="https:"||base.username||base.password||base.port||
    !/^ep-[a-z0-9-]+\.neonauth\.[a-z0-9.-]+\.neon\.tech$/.test(base.hostname)||
    base.hostname.split(".")[0]!==production.endpoint_id||
    base.pathname!=="/neondb/auth"||base.search||base.hash||base.href!==auth.base_url||
    auth.jwks_url!==base.href+"/.well-known/jwks.json")
   throw Error("Unexpected production Auth URL");
 return {NEON_AUTH_JWKS_URL:auth.jwks_url,NEON_AUTH_ISSUER:base.origin,NEON_AUTH_AUDIENCE:base.href};
}
export async function resolveAdminRehearsalAuth({apiKey,fetchImpl=fetch}={}){
 const production=await resolveNeonAuthProduction({apiKey,fetchImpl});
 const response=await fetchImpl("https://console.neon.tech/api/v2/projects/"+production.project_id+"/branches/"+production.branch_id+"/auth",{
  method:"GET",headers:{Authorization:"Bearer "+apiKey,Accept:"application/json"},redirect:"error",
  signal:AbortSignal.timeout(10000)
 });
 if(!response.ok)throw Error("Neon Auth metadata lookup failed (HTTP "+response.status+")");
 const vars=rehearsalAuthBindings(production,await response.json());
 const current=await resolveNeonAuthProduction({apiKey,fetchImpl});
 for(const key of ["project_id","branch_id","endpoint_id","host"]){
  if(current[key]!==production[key])throw Error("Production changed during Auth verification");
 }
 return {project_id:current.project_id,branch_id:current.branch_id,endpoint_id:current.endpoint_id,verified_at:current.verified_at,vars};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(await resolveAdminRehearsalAuth({apiKey:process.env.FBMN_NEON_API_KEY})));}
 catch{console.error("Admin rehearsal Auth verification failed; do not deploy or use stale URLs.");process.exitCode=1;}
}
