import {createWebsiteSettingsRepositories} from "../turso/website-settings-repository.mjs";
export function siteMode(env,name){
 if(!["FBMN_WEB_HOME_LAYOUT_DB","FBMN_WEB_CATEGORY_DISPLAY_DB"].includes(name))
  throw Error("website_settings_unavailable");
 const mode=env[name]??"neon";
 if(mode!=="neon"&&mode!=="turso")throw Error("website_settings_unavailable");
 return mode;
}
export async function tursoSiteSettings(env,createClient){
 if(siteMode(env,"FBMN_WEB_HOME_LAYOUT_DB")!=="turso"&&
    siteMode(env,"FBMN_WEB_CATEGORY_DISPLAY_DB")!=="turso")
  throw Error("website_settings_unavailable");
 return createWebsiteSettingsRepositories(env,createClient??(await import("@libsql/client/web")).createClient);
}
