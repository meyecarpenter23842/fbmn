import { createSeoRepository } from "../turso/seo-repository.mjs";
export function seoMode(env){
 const mode=env.FBMN_WEB_SEO_DB??"neon";
 if(mode!=="neon"&&mode!=="turso")throw Error("seo_unavailable");
 return mode;
}
export async function tursoSeo(env,createClient){
 if(seoMode(env)!=="turso")throw Error("seo_unavailable");
 return createSeoRepository(env,createClient??(await import("@libsql/client/web")).createClient);
}
