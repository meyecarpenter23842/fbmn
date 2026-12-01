import test from "node:test";
import assert from "node:assert/strict";
import { createSnapshot, encryptSnapshotWithKey, decryptSnapshot } from "../snapshot.mjs";
import worker,{runBackup,verifyJob} from "../worker-backup.mjs";
import { EXPECTED_TABLES, assertTableInventory } from "../production-inventory.mjs";
const key="1a".repeat(32);
const now=Date.parse("2026-12-01T02:00:00Z");
const id="test-job-123456";
function fixture(){
  return createSnapshot({source:"synthetic"},EXPECTED_TABLES.map(([schema,name])=>({schema,name,
    columns:[{name:"id",pg_type:"text"}],rows:[[["json","synthetic"]]]})));
}
function bucket({corrupt=false}={}){
  const map=new Map();
  return {map,async put(k,v,opts={}){
    if (opts.onlyIf?.etagDoesNotMatch==="*" && map.has(k)) return null;
    map.set(k,v);return {key:k};
  },async get(k){
    if (!map.has(k)) return null;
    return {text:async()=>corrupt?map.get(k)+"!":map.get(k)};
  }};
}
function env(b=bucket()){
  return {BACKUP_BUCKET:b,FBMN_BACKUP_RUNTIME_APPROVED:"paid-load-tested-v1",FBMN_NEON_EXPORT_URL:"synthetic",FBMN_NEON_API_KEY:"synthetic",
    BACKUP_KEY:{get:async()=>key},FBMN_BACKUP_JOB_ID:id,FBMN_BACKUP_JOB_EXPIRES:String(now+60000)};
}
const opts={now:()=>now,exporter:async()=>fixture(),uuid:()=>"test-uuid"};
test("vault key encrypts and authenticates snapshot; legacy decrypt function supports both formats",()=>{
  const snapshot=fixture();
  const cipher=encryptSnapshotWithKey(snapshot,key);
  assert.ok(!cipher.includes("synthetic"));
  assert.deepEqual(decryptSnapshot(cipher,key),snapshot);
  assert.throws(()=>decryptSnapshot(cipher,"2b".repeat(32)));
  assert.throws(()=>encryptSnapshotWithKey(snapshot,"human password"));
});
test("Worker has no HTTP export interface and requires armed job",async()=>{
  assert.equal((await worker.fetch()).status,404);
  assert.throws(()=>verifyJob({...env(),FBMN_BACKUP_JOB_EXPIRES:String(now)},now));
  assert.throws(()=>verifyJob({...env(),FBMN_BACKUP_JOB_EXPIRES:String(now+3600001)},now));
  assert.throws(()=>verifyJob({...env(),BACKUP_KEY:null},now));
});
test("backup uploads ciphertext and verifies 93 tables; repeated job does not reexport",async()=>{
  const e=env();
  const result=await runBackup(e,opts);
  assert.equal(result.status,"verified");assert.equal(result.table_count,93);
  const cipher=e.BACKUP_BUCKET.map.get(result.object);
  assert.ok(!cipher.includes("synthetic"));
  assert.equal(decryptSnapshot(cipher,key).tables.length,93);
  assert.deepEqual(await runBackup(e,{...opts,exporter:async()=>{throw Error("unexpected");}}),{status:"already_started"});
});
test("backup fails on incomplete source and never writes an archive",async()=>{
  const e=env();
  const snap=fixture();snap.tables.pop();
  await assert.rejects(runBackup(e,{...opts,exporter:async()=>snap}),/backup_failed_export/);
  assert.equal([...e.BACKUP_BUCKET.map.keys()].filter(x=>x.startsWith("neon/")).length,0);
});
test("corrupt R2 readback is never marked verified",async()=>{
  const e=env(bucket({corrupt:true}));
  await assert.rejects(runBackup(e,opts),/backup_failed_readback/);
  assert.equal(JSON.parse(e.BACKUP_BUCKET.map.get("jobs/"+id+"/status.json")).status,"failed");
});

test("same-count rename or duplicate cannot pass exact production inventory",async()=>{
  for (const replacement of ["unexpected_renamed_table",EXPECTED_TABLES[1][1]]) {
    const e=env();const snap=fixture();snap.tables[0].name=replacement;
    await assert.rejects(runBackup(e,{...opts,exporter:async()=>snap}),/backup_failed_export/);
    assert.equal([...e.BACKUP_BUCKET.map.keys()].filter(k=>k.startsWith("neon/")).length,0);
  }
  assert.doesNotThrow(()=>assertTableInventory([...EXPECTED_TABLES].reverse()));
});
test("unapproved runtime cannot acquire lock or read database",async()=>{
  const e=env();delete e.FBMN_BACKUP_RUNTIME_APPROVED;
  await assert.rejects(runBackup(e,{...opts,exporter:async()=>{throw Error("unexpected read");}}),/backup_runtime_not_approved/);
  assert.equal(e.BACKUP_BUCKET.map.size,0);
});
