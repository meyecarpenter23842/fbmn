import { open, unlink } from "node:fs/promises";

export const PROJECT_ID="lively-paper-20200386";
const API="https://console.neon.tech/api/v2/projects/"+PROJECT_ID;

// Never connect before checking live control-plane metadata. The API token is
// separate from the database credential and is never sent to PostgreSQL or R2.
export async function verifyProductionSource(connectionString,apiKey,fetcher=globalThis.fetch) {
  if (typeof apiKey!=="string" || !apiKey.trim()) throw new Error("missing_neon_api_key");
  let url;
  try { url=new URL(connectionString); } catch { throw new Error("invalid_neon_url"); }
  if (!["postgres:","postgresql:"].includes(url.protocol) ||
      !url.hostname.endsWith(".neon.tech") || !url.username || !url.password ||
      (url.port && url.port!=="5432")) throw new Error("invalid_neon_url");
  // node-postgres connection-string parameters can override host/user/SSL.
  // Reject ambiguous duplicate parameters, host overrides and insecure SSL.
  const allowed=new Set(["sslmode","channel_binding"]);
  const seen=new Set();
  for (const [key,value] of url.searchParams) {
    if (!allowed.has(key) || seen.has(key)) throw new Error("unexpected_neon_url_parameter");
    if (key==="sslmode" && !["require","verify-ca","verify-full"].includes(value))
      throw new Error("insecure_neon_ssl");
    if (key==="channel_binding" && !["require","prefer","disable"].includes(value))
      throw new Error("invalid_channel_binding");
    seen.add(key);
  }
  async function get(path) {
    const response=await fetcher(API+path,{headers:{Authorization:"Bearer "+apiKey,Accept:"application/json"},
      redirect:"error",signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error("neon_metadata_unavailable");
    return response.json();
  }
  const {branches}=await get("/branches");
  if (!Array.isArray(branches)) throw new Error("invalid_neon_metadata");
  const defaults=branches.filter(b=>b.default===true);
  if (defaults.length!==1) throw new Error("ambiguous_neon_production");
  const branch=defaults[0];
  if (branch.name!=="production" || branch.primary!==true ||
      branch.project_id!==PROJECT_ID || !/^br-[a-z0-9-]+$/.test(branch.id))
    throw new Error("neon_production_not_verified");
  const {endpoints}=await get("/branches/"+branch.id+"/endpoints");
  if (!Array.isArray(endpoints)) throw new Error("invalid_neon_endpoints");
  const endpoint=endpoints.find(e=>e.branch_id===branch.id &&
    e.project_id===PROJECT_ID && e.type==="read_write" && e.disabled===false &&
    e.host===url.hostname);
  if (!endpoint) throw new Error("neon_endpoint_not_production");
  // Require a real database path and avoid connection-string query overrides.
  const database=decodeURIComponent(url.pathname.slice(1));
  if (!database || database.includes("/") || database.includes("\0")) throw new Error("invalid_neon_database");
  return {project_id:PROJECT_ID,branch_id:branch.id,endpoint_id:endpoint.id,
    database,host:url.hostname,user:decodeURIComponent(url.username),password:decodeURIComponent(url.password)};
}

// Exclusive create: never delete a preexisting archive on EEXIST.
// If writing, flushing or closing fails, clean up only the newly created file.
export async function writeExclusiveArchive(path,encrypted,fs={open,unlink}) {
  const handle=await fs.open(path,"wx",0o600);
  try {
    await handle.writeFile(encrypted,"utf8");
    await handle.sync();
    await handle.close();
  } catch (error) {
    await handle.close().catch(()=>{});
    try { await fs.unlink(path); }
    catch { throw new Error("incomplete_archive_cleanup_failed"); }
    throw error;
  }
}
