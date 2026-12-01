// Read-only Neon management API lookup. No database SQL, credentials or writes.
// Keep the API key in the environment of the trusted operator; never log it.
import { pathToFileURL } from 'node:url';
const PROJECT = 'lively-paper-20200386';
const ROOT = 'https://console.neon.tech/api/v2/projects/' + PROJECT;
export async function resolveNeonAuthProduction({apiKey, fetchImpl=fetch}={}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('Neon management API key is required');
  async function get(path) {
    const response = await fetchImpl(ROOT + path, {
      method: 'GET',
      headers: {Authorization: 'Bearer ' + apiKey, Accept:'application/json'},
      redirect:'error',
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('Neon read-only metadata lookup failed (HTTP '+response.status+')');
    return response.json();
  }
  // Search results may be partial and paginated: exact name and flags are mandatory.
  let cursor;
  const seen=new Set();
  const matches=[];
  do {
    const qs=new URLSearchParams({search:'production',limit:'100'});
    if (cursor) qs.set('cursor',cursor);
    const response=await get('/branches?'+qs);
    if (!Array.isArray(response.branches)) throw new Error('Invalid Neon branch metadata');
    matches.push(...response.branches.filter(b=>b.name==='production'));
    cursor=response.pagination?.next;
    if (cursor) {
      if (typeof cursor!=='string' || seen.has(cursor) || seen.size>=50) throw new Error('Invalid Neon branch pagination');
      seen.add(cursor);
    }
  } while(cursor);
  if (matches.length!==1) throw new Error('Exactly one live production branch is required');
  const branch=matches[0];
  if (branch.project_id!==PROJECT || branch.primary!==true || branch.default!==true ||
      branch.current_state!=='ready' || !/^br-[a-z0-9-]+$/.test(branch.id??'')) {
    throw new Error('Production branch identity or readiness is not verified');
  }
  const response=await get('/branches/'+branch.id+'/endpoints');
  if (!Array.isArray(response.endpoints)) throw new Error('Invalid Neon endpoint metadata');
  const candidates=response.endpoints.filter(e=>e.type==='read_write' && e.disabled===false);
  if (candidates.length!==1) throw new Error('Exactly one enabled read-write endpoint is required');
  const endpoint=candidates[0];
  const host=endpoint.hosts?.read_write_host;
  if (endpoint.project_id!==PROJECT || endpoint.branch_id!==branch.id ||
      !/^ep-[a-z0-9-]+$/.test(endpoint.id??'') ||
      typeof host!=='string' || host!==endpoint.host ||
      host.split('.')[0]!==endpoint.id || !/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host) ||
      host.split('.')[0].endsWith('-pooler')) throw new Error('Direct production endpoint identity is not verified');
  return {project_id:PROJECT,branch_id:branch.id,endpoint_id:endpoint.id,host,verified_at:new Date().toISOString()};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const result=await resolveNeonAuthProduction({apiKey:process.env.FBMN_NEON_API_KEY});
    console.log(JSON.stringify(result));
  } catch {
    console.error('Neon production endpoint verification failed. Do not provision or reuse the Auth bridge.');
    process.exitCode=1;
  }
}
