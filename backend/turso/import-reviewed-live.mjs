#!/usr/bin/env node
// Explicit, manual DB04 import gate: ciphertext stays local, Neon Auth stays Neon.
// PRECHECK and VERIFY are strictly read-only. APPLY requires a separately verified
// recoverable backup and an Owner-authorized data freeze, never a CI job or cron.
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createClient} from "@libsql/client";
import {decryptSnapshot} from "./snapshot.mjs";
import {tursoTargetConfig} from "./target-config.mjs";
import {initializeReviewedSchema,loadReviewedBusiness,prepareReviewedBusiness} from "./reviewed-business-import.mjs";
import {verifyReviewedDestination} from "./verify-reviewed-destination.mjs";
import {verifySourcePublicViews} from "./public-view-contract.mjs";
import {assertFreezePrecedesSnapshot} from "./freeze-provenance.mjs";

export const importApprovalPhrase="APPLY_84_BUSINESS_TABLES_TO_EMPTY_TURSO";
export function requestedImportAction(env){
 const action=env.FBMN_REVIEWED_IMPORT_ACTION??"precheck";
 if(!["precheck","verify","apply"].includes(action))throw Error("invalid_reviewed_import_action");
 if(action==="apply"&&(env.FBMN_REVIEWED_IMPORT_APPROVAL!==importApprovalPhrase||
   env.FBMN_SOURCE_WRITES_FROZEN!=="true"||
   env.FBMN_EXTERNAL_ENCRYPTED_BACKUP_RESTORED!=="true"))
  throw Error("reviewed_import_requires_backup_freeze_and_approval");
 return action;
}
const query=async(db,sql)=>(await db.execute(sql)).rows;
export async function runReviewedImport(env,{loadArchive=readFile,createDb=createClient}={}){
 // Validate the authorization before opening either ciphertext or database.
 const action=requestedImportAction(env);
 if(typeof env.FBMN_EXPORT_PATH!=="string"||!env.FBMN_EXPORT_PATH.endsWith(".enc.json")||
   typeof env.FBMN_EXPORT_PASSPHRASE!=="string"||env.FBMN_EXPORT_PASSPHRASE.length<16)
  throw Error("missing_verified_encrypted_archive");
 const config=tursoTargetConfig(env);
 const archive=await loadArchive(env.FBMN_EXPORT_PATH,"utf8");
 const snapshot=decryptSnapshot(archive,env.FBMN_EXPORT_PASSPHRASE);
 const plan=prepareReviewedBusiness(snapshot); // Validate all 93 identities, 84 source schemas before writing.
 verifySourcePublicViews(snapshot); // Exact 23 reviewed PostgreSQL views/definitions.
 if(action!=="precheck")
   assertFreezePrecedesSnapshot(snapshot.metadata,env.FBMN_SOURCE_FROZEN_AT);
 if(plan.length!==84)throw Error("reviewed_business_table_count_mismatch");
 const expectedRows=plan.reduce((n,t)=>n+t.values.length,0);
 const db=createDb({...config,intMode:"bigint"});
 try{
  const nameRows=await query(db,"SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1");
  if(action==="precheck")return {
   status:"source_archive_verified",action,business_tables:84,source_business_rows:expectedRows,
   auth_tables_to_copy:0,target_empty:nameRows.length===0,
   freeze_before_export_attested: snapshot.metadata?.source_freeze_attestation==="writes_frozen_before_export" &&
     typeof snapshot.metadata?.source_transaction_started_at==="string",
   production_cutover:false
  };
  if(action==="verify"){
   const report=await verifyReviewedDestination(db,snapshot);
   return {...report,action,source_business_rows:expectedRows,production_cutover:false};
  }
  if(nameRows.length)throw Error("reviewed_import_requires_empty_target");
  // Stop on any DDL, FK, checksum, remote transaction or readback failure.
  // Never automatically drop partial DDL/data and never mutate live Neon.
  await initializeReviewedSchema(db);
  const loaded=await loadReviewedBusiness(db,snapshot);
  if(loaded.tables!==84||loaded.rows!==expectedRows||loaded.auth_tables_copied!==0)
   throw Error("reviewed_import_count_mismatch");
  const verified=await verifyReviewedDestination(db,snapshot);
  if(verified.business_rows!==expectedRows)throw Error("reviewed_import_postcommit_count_mismatch");
  return {...verified,action,source_business_rows:expectedRows,
   production_cutover:false,neon_auth_unchanged:true};
 }finally{db.close();}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 runReviewedImport(process.env)
  .then(report=>console.log(JSON.stringify(report)))
  .catch(()=>{console.error("Reviewed import/preflight failed; no cutover. Inspect privately; never rerun APPLY against a partial target.");process.exitCode=1;});
}
