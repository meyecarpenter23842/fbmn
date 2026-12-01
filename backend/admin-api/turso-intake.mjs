import {createPublicIntakeRepository} from "../turso/intake-repository.mjs";
import {inboxMode} from "./turso-inbox.mjs";
export function publicIntakeMode(env){
 const mode=env?.FBMN_PUBLIC_INTAKE_DB??"neon";
 if(mode!=="neon"&&mode!=="turso")throw Error("intake_unavailable");
 return mode;
}
export async function tursoPublicIntake(env,createClient){
 if(publicIntakeMode(env)!=="turso"||
    inboxMode(env,"FBMN_ADMIN_CONTACT_INBOX_DB")!=="turso"||
    inboxMode(env,"FBMN_ADMIN_OUTSOURCING_INBOX_DB")!=="turso")
    throw Error("intake_unavailable");
 return createPublicIntakeRepository(env,createClient??(await import("@libsql/client/web")).createClient);
}
