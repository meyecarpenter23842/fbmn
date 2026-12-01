import { Client } from "pg";
import { createHash, randomUUID } from "node:crypto";
import { verifyProductionSource } from "./neon-source.mjs";
import { exportNeon } from "./export-neon-core.mjs";
import { EXPECTED_TABLES, assertTableInventory } from "./production-inventory.mjs";
import { encryptSnapshotWithKey, decryptSnapshot, validateSnapshot } from "./snapshot.mjs";

// A single explicitly provisioned job. No public HTTP API, no automatic
// recurring schedule, no writes to PostgreSQL or Turso.
// Full-snapshot processing is deliberately unsupported on the Free tier.
// Operator must verify paid runtime and synthetic load test before arming.
// This is an explicit deployment attestation, not runtime plan detection.
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const JSON_TYPE={httpMetadata:{contentType:"application/json"}};

export function verifyJob(env,now=Date.now()) {
  if (env.FBMN_BACKUP_RUNTIME_APPROVED!=="paid-load-tested-v1")
    throw new Error("backup_runtime_not_approved");
  const id=env.FBMN_BACKUP_JOB_ID;
  const expires=Number(env.FBMN_BACKUP_JOB_EXPIRES);
  if (typeof id!=="string" || !/^[a-zA-Z0-9_-]{12,80}$/.test(id) ||
      !Number.isSafeInteger(expires) || expires<=now || expires-now>3600000)
    throw new Error("backup_job_not_armed");
  if (!env.BACKUP_BUCKET || !env.FBMN_NEON_EXPORT_URL || !env.FBMN_NEON_API_KEY ||
      !env.BACKUP_KEY || typeof env.BACKUP_KEY.get!=="function")
    throw new Error("backup_bindings_missing");
  return {id,expires};
}

async function exportProduction(env) {
  const source=await verifyProductionSource(env.FBMN_NEON_EXPORT_URL,env.FBMN_NEON_API_KEY);
  if (source.database!=="neondb" || source.user!=="neondb_owner")
    throw new Error("backup_requires_complete_source_access");
  source.expected_tables=EXPECTED_TABLES;
  const client=new Client({
    host:source.host,port:5432,database:source.database,user:source.user,password:source.password,
    ssl:{rejectUnauthorized:true},connectionTimeoutMillis:15000,
    query_timeout:60000,statement_timeout:60000
  });
  try {
    await client.connect();
    return await exportNeon(client,source);
  } finally {
    await client.end().catch(()=>{});
  }
}

export async function runBackup(env,{now=()=>Date.now(),exporter=exportProduction,uuid=randomUUID}={}) {
  const {id,expires}=verifyJob(env,now());
  // Lock once per explicitly armed job; retries require a NEW job id and
  // verification. Never overwrite a completed archive or run on every cron tick.
  const lock="jobs/"+id+"/lock.json";
  const acquired=await env.BACKUP_BUCKET.put(lock,JSON.stringify({status:"started"}),{
    ...JSON_TYPE,onlyIf:{etagDoesNotMatch:"*"}
  });
  if (!acquired) return {status:"already_started"};
  let step="read_secret";
  const statusKey="jobs/"+id+"/status.json";
  try {
    const key=await env.BACKUP_KEY.get();
    if (typeof key!=="string" || !/^[0-9a-f]{64}$/i.test(key)) throw new Error("bad_backup_key");
    if (now()>=expires) throw new Error("job_expired");
    step="export";
    const snapshot=await exporter(env);
    const summary=validateSnapshot(snapshot);
    assertTableInventory(snapshot.tables);
    step="encrypt";
    const encrypted=encryptSnapshotWithKey(snapshot,key);
    const sha256=hash(encrypted);
    // Independent decrypt + validation before upload.
    validateSnapshot(decryptSnapshot(encrypted,key));
    const date=new Date(now()).toISOString().slice(0,10).replaceAll("-","/");
    const object="neon/"+date+"/fbmn-neon-"+id+"-"+uuid()+".enc.json";
    if (now()>=expires) throw new Error("job_expired");
    step="upload";
    const put=await env.BACKUP_BUCKET.put(object,encrypted,{
      httpMetadata:{contentType:"application/octet-stream"},
      onlyIf:{etagDoesNotMatch:"*"}
    });
    if (!put) throw new Error("archive_already_exists");
    step="readback";
    const readback=await env.BACKUP_BUCKET.get(object);
    if (!readback) throw new Error("archive_missing");
    const stored=await readback.text();
    if (hash(stored)!==sha256) throw new Error("r2_checksum_mismatch");
    validateSnapshot(decryptSnapshot(stored,key));
    const status={status:"verified",object,sha256,...summary,completed_at:new Date(now()).toISOString()};
    await env.BACKUP_BUCKET.put(statusKey,JSON.stringify(status),JSON_TYPE);
    return status;
  } catch {
    // Do not log error text, SQL, URL, keys, rows or decrypted content.
    await env.BACKUP_BUCKET.put(statusKey,JSON.stringify({status:"failed",step}),JSON_TYPE).catch(()=>{});
    throw new Error("backup_failed_"+step);
  }
}

export default {
  fetch(){return new Response("Not Found",{status:404});},
  async scheduled(_controller,env){await runBackup(env);}
};
