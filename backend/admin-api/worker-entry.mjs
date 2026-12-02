import { createAdminStagingWorker } from "./staging-worker.mjs";
import {WorkerEntrypoint} from "cloudflare:workers";
import {Client} from "pg";
import {createCredentialStore} from "./chatbot-credentials.mjs";
import {deliverScheduledPush} from "./ceo-push-cron.mjs";
import {saveChatTurn} from "./chat-history-service.mjs";
import {runChat} from "./chatbot-runtime.mjs";
import {assertDatabaseIdentity,configuredDatabase,matchesConfiguredDatabase} from "../shared/database-identity.mjs";
import {createCeoLiveWorker} from "./ceo-db-rehearsal-handler.mjs";
const adminWorker=createAdminStagingWorker({});
const ceoLiveWorker=createCeoLiveWorker({createClient:opts=>new Client(opts)});

export default {
 fetch(request,env,ctx){
  if(new URL(request.url).pathname==="/v1/ceo/db"){
   if(env.EXPECTED_DB_NAME!=="fbmn_live")return new Response(null,{status:404});
   return ceoLiveWorker.fetch(request,env,ctx);
  }
  return adminWorker.fetch(request,env,ctx);
 },
 scheduled(_controller,env,ctx){
  if(!configuredDatabase(env.EXPECTED_DB_NAME))return;
  ctx.waitUntil(deliverScheduledPush(env));
 }
};
// Named RPC entrypoint is only reachable through a Cloudflare service binding.
export class ChatbotGateway extends WorkerEntrypoint {
 // Versioned RPC method deliberately has no legacy chat() alias: an old
 // caller or callee must fail closed, not silently discard the target.
 async chatForDatabase(request,visitor,callerDatabase){
  const env=this.env;
  if(!matchesConfiguredDatabase(callerDatabase,env.EXPECTED_DB_NAME))throw Error("unavailable");
  const db=async work=>{
   if(env.EXPECTED_ADMIN_DB_ROLE!=="fbmn_admin_http_staging"||!env.ADMIN_HYPERDRIVE?.connectionString||!configuredDatabase(env.EXPECTED_DB_NAME))throw Error("unavailable");
   const client=new Client({connectionString:env.ADMIN_HYPERDRIVE.connectionString,connectionTimeoutMillis:3500,query_timeout:3500,statement_timeout:3500});
   try{await client.connect();
    await assertDatabaseIdentity(client,env.EXPECTED_ADMIN_DB_ROLE,env.EXPECTED_DB_NAME);
    return await work(client);
   }finally{await client.end();}
  };
  return runChat({request,visitor,saveTurn:turn=>db(client=>saveChatTurn(client,turn)),secret:env.DIALOGFLOW_SERVICE_ACCOUNT_JSON,loadSecret:revision=>createCredentialStore(env.CHATBOT_CREDENTIALS_R2,env.CHATBOT_CREDENTIAL_KEY)?.read(revision),db:()=>db(async client=>(await client.query("SELECT config,revision FROM fbmn_catalog_private.website_chatbot_config WHERE singleton=true")).rows[0])});
 }
}
