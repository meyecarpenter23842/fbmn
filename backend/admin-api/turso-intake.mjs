import {createPublicIntakeRepository} from "../turso/intake-repository.mjs";
export function publicIntakeMode(env){
 const mode=env?.FBMN_PUBLIC_INTAKE_DB??"neon";
 if(mode!=="neon"&&mode!=="turso")throw Error("intake_unavailable");
 return mode;
}
export async function tursoPublicIntake(env,createClient){
 if(publicIntakeMode(env)!=="turso")throw Error("intake_unavailable");
 return createPublicIntakeRepository(env,createClient??(await import("@libsql/client/web")).createClient);
}
