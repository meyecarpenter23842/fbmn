import { createAppDownloadRepository } from "../turso/app-download-repository.mjs";
import { validateAppDownload } from "./app-download-service.mjs";
export function appDownloadMode(env) {
  const mode=env.FBMN_APP_DOWNLOAD_DB??"neon";
  if(mode!=="neon"&&mode!=="turso")throw Error("config_unavailable");
  return mode;
}
export async function tursoAppDownload(env,createClient) {
  if(appDownloadMode(env)!=="turso")throw Error("config_unavailable");
  const factory=createClient??(await import("@libsql/client/web")).createClient;
  return createAppDownloadRepository(env,factory,validateAppDownload);
}
