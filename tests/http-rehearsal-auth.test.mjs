import test from "node:test";
import assert from "node:assert/strict";
import {rehearsalAuthBindings,resolveAdminRehearsalAuth} from "../scripts/resolve-admin-rehearsal-auth.mjs";
const project="lively-paper-20200386",branch="br-current-1",endpoint="ep-current-1";
const host=endpoint+".c-7.us-east-2.aws.neon.tech";
const origin="https://"+endpoint+".neonauth.c-7.us-east-2.aws.neon.tech";
const production={project_id:project,branch_id:branch,endpoint_id:endpoint,host};
const auth={branch_id:branch,auth_provider:"better_auth",db_name:"neondb",base_url:origin+"/neondb/auth",jwks_url:origin+"/neondb/auth/.well-known/jwks.json"};
test("Admin rehearsal bindings use the integration record, not a checked-in endpoint",()=>{
 assert.deepEqual(rehearsalAuthBindings(production,auth),{NEON_AUTH_JWKS_URL:auth.jwks_url,NEON_AUTH_ISSUER:origin,NEON_AUTH_AUDIENCE:auth.base_url});
 for(const patch of [{branch_id:"br-stale-1"},{db_name:"other"},{auth_provider:"stack"},{base_url:"https://evil.invalid/neondb/auth"},{base_url:origin+"/neondb/auth?x=1"},{jwks_url:origin+"/other/jwks.json"},{base_url:origin+"/neondb/auth/"}])
  assert.throws(()=>rehearsalAuthBindings(production,{...auth,...patch}));
 assert.throws(()=>rehearsalAuthBindings({...production,project_id:"other"},auth));
});
function metadata({changed=false,authOverride={}}={}){
 let branchReads=0;
 return async(url,options)=>{
  assert.equal(options.method,"GET");assert.equal(options.redirect,"error");
  assert.equal(options.headers.Authorization,"Bearer test-key");
  const u=new URL(url),root="/api/v2/projects/"+project;
  assert.equal(u.origin,"https://console.neon.tech");
  if(u.pathname===root+"/branches"){
   branchReads++;
   return Response.json({branches:[{id:changed&&branchReads>1?"br-new-1":branch,name:"production",project_id:project,primary:true,default:true,current_state:"ready"}]});
  }
  if(u.pathname===root+"/branches/"+branch+"/auth")return Response.json({...auth,...authOverride});
  if(u.pathname.startsWith(root+"/branches/")&&u.pathname.endsWith("/endpoints")){
   const id=u.pathname.split("/").at(-2);
   return Response.json({endpoints:[{id:endpoint,host,hosts:{read_write_host:host},project_id:project,branch_id:id,type:"read_write",disabled:false}]});
  }
  throw Error("Unexpected lookup");
 };
}
test("preflight fetches the current branch Auth metadata and rechecks production identity",async()=>{
 const r=await resolveAdminRehearsalAuth({apiKey:"test-key",fetchImpl:metadata()});
 assert.equal(r.branch_id,branch);
 assert.deepEqual(r.vars,rehearsalAuthBindings(production,auth));
 assert.equal(Object.hasOwn(r,"apiKey"),false);
 await assert.rejects(resolveAdminRehearsalAuth({apiKey:"test-key",fetchImpl:metadata({changed:true})}),/Production changed/);
 await assert.rejects(resolveAdminRehearsalAuth({apiKey:"test-key",fetchImpl:metadata({authOverride:{branch_id:"br-stale-1"}})}),/Unverified/);
 await assert.rejects(resolveAdminRehearsalAuth({fetchImpl:metadata()}),/key is required/);
});

test("reject coherent stale Auth URLs after endpoint rotation on the same production branch",async()=>{
 const staleOrigin=origin.replace(endpoint,"ep-stale-1");
 const stale={base_url:staleOrigin+"/neondb/auth",jwks_url:staleOrigin+"/neondb/auth/.well-known/jwks.json"};
 assert.throws(()=>rehearsalAuthBindings(production,{...auth,...stale}),/Unexpected production Auth URL/);
 assert.throws(()=>rehearsalAuthBindings({...production,endpoint_id:undefined},auth),/Unverified production Auth integration/);
 await assert.rejects(resolveAdminRehearsalAuth({apiKey:"test-key",fetchImpl:metadata({authOverride:stale})}),/Unexpected production Auth URL/);
});
