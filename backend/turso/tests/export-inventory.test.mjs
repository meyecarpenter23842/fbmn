import test from "node:test";
import assert from "node:assert/strict";
import {exportNeon} from "../export-neon-core.mjs";
import {EXPECTED_TABLES} from "../production-inventory.mjs";
const source={project_id:"synthetic",branch_id:"synthetic",endpoint_id:"synthetic",database:"neondb"};
test("shared exporter rejects incomplete, renamed and caller-overridden inventories before reading any data",async()=>{
 for(const list of [EXPECTED_TABLES.slice(1),EXPECTED_TABLES.map((p,i)=>i===0?[p[0],"renamed"]:p)]){
   const calls=[];
   const client={query:async sql=>{
     assert.equal(typeof sql,"string");
     calls.push(sql);
     if(sql.includes("current_database()"))return {rows:[{database:"neondb",runtime_role:"synthetic"}]};
     if(sql.includes("c.relkind = 'p'"))return {rows:list.map(([schema_name,table_name])=>({schema_name,table_name}))};
     if(sql.startsWith("BEGIN")||sql.startsWith("SET LOCAL")||sql==="ROLLBACK")return {rows:[]};
     throw Error("unexpected query after inventory mismatch");
   }};
   for(const metadata of [source,{...source,expected_tables:list}]){
     await assert.rejects(exportNeon(client,metadata),/source_inventory_mismatch/);
     assert.equal(calls.at(-1),"ROLLBACK");
   }
 }
});

test("final Neon export checks server transaction clock before accepting freeze and before reading rows",async()=>{
 const before="2026-12-01T00:00:00.999999Z",frozenAt="2026-12-01T00:00:01.000000Z";
 const calls=[];
 const client={query:async sql=>{
  calls.push(sql);
  if(sql.startsWith("BEGIN")||sql.startsWith("SET LOCAL")||sql==="ROLLBACK")return {rows:[]};
  if(sql.includes("source_transaction_started_at"))return {rows:[{source_transaction_started_at:before}]};
  throw Error("unexpected query after invalid freeze provenance");
 }};
 await assert.rejects(exportNeon(client,source,{sourceFreezeAt:frozenAt}),/source_export_started_before_freeze/);
 assert.equal(calls.at(-1),"ROLLBACK");
 assert.equal(calls.some(x=>x.includes("SELECT * FROM")),false);
 const callsBefore=calls.length;
 await assert.rejects(exportNeon(client,source,{sourceFreezeAt:"2026-02-30T00:00:00.000000Z"}),/reviewed_freeze_timestamp_invalid/);
 assert.equal(calls.length,callsBefore);
});
