import {createPublicReadRepository} from "../turso/public-read-repository.mjs";
export function publicReadMode(env){
 const mode=env?.FBMN_PUBLIC_READ_DB??"neon";
 if(mode!=="neon"&&mode!=="turso")throw Error("public_read_unavailable");
 return mode;
}
export async function tursoPublicRead(env,createClient){
 if(publicReadMode(env)!=="turso")throw Error("public_read_unavailable");
 return createPublicReadRepository(env,createClient??(await import("@libsql/client/web")).createClient);
}
