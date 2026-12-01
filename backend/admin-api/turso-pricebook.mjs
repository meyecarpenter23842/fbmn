import {createPricebookRepository} from "../turso/pricebook-repository.mjs";
export function pricebookMode(env){
 const mode=env?.FBMN_PRICEBOOK_DB??"neon";
 if(mode!=="neon"&&mode!=="turso")throw Error("pricebook_unavailable");
 return mode;
}
export async function tursoPricebook(env,createClient){
 if(pricebookMode(env)!=="turso")throw Error("pricebook_unavailable");
 return createPricebookRepository(env,createClient??(await import("@libsql/client/web")).createClient);
}
