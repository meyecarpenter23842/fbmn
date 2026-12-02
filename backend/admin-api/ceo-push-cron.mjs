import {configuredDatabase} from "../shared/database-identity.mjs";
// DL12C — Cloudflare scheduled trigger (not an unauthenticated HTTP route).
const URL="https://ceo.fbmn.vn/api/ceo/push/dispatch";
export async function deliverScheduledPush(env,send=fetch){
 const secret=env?.FBMN_CEO_PUSH_DISPATCH_SECRET;
 const database=env?.EXPECTED_DB_NAME;
 if(typeof secret!=="string"||secret.length<32||!configuredDatabase(database))return false;
 // POST is an intentional protocol change: stale GET-only gateways cannot
 // accept this request and stale GET callers cannot invoke the new handler.
 const response=await send(URL,{
  method:"POST",redirect:"manual",cache:"no-store",
  headers:{Authorization:"Bearer "+secret,"X-FBMN-Database-Name":database},
  signal:AbortSignal.timeout(20000)
 });
 if(response.status!==200||!response.ok)throw Error("CEO push dispatcher unavailable");
 return true;
}
