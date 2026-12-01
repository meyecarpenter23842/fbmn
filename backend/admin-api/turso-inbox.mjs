import {createAdminInboxRepository} from "../turso/inbox-repository.mjs";
const MODES=new Set(["FBMN_ADMIN_CONTACT_INBOX_DB","FBMN_ADMIN_OUTSOURCING_INBOX_DB"]);
export function inboxMode(env,name){
 if(!MODES.has(name))throw Error("inbox_unavailable");
 const mode=env?.[name]??"neon";
 if(mode!=="neon"&&mode!=="turso")throw Error("inbox_unavailable");
 return mode;
}
export async function tursoInbox(env,createClient){
 if(inboxMode(env,"FBMN_ADMIN_CONTACT_INBOX_DB")!=="turso"&&
    inboxMode(env,"FBMN_ADMIN_OUTSOURCING_INBOX_DB")!=="turso")throw Error("inbox_unavailable");
 return createAdminInboxRepository(env,createClient??(await import("@libsql/client/web")).createClient);
}
