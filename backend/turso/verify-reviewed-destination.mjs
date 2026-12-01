// Independent post-commit data parity verification. No remote DB writes.
// The source is an authenticated decrypted snapshot, never a live SQL dump.
// Contains business tables only; Neon Auth must remain completely absent.
import {prepareReviewedBusiness,REVIEWED_TABLES} from "./reviewed-business-import.mjs";
import {landingChecksum} from "./import-landing.mjs";
import {quoteIdentifier} from "./snapshot.mjs";

const FTS="fbmn_catalog_private__chat_turns_fts";
const FTS_SHADOWS=Object.freeze([FTS,FTS+"_data",FTS+"_idx",FTS+"_docsize",FTS+"_config"]);
const query=(db,sql,args=[])=>db.execute({sql,args}).then(r=>r.rows);
const fail=code=>{throw Error(code);};
export async function verifyReviewedDestination(db,snapshot){
 if(typeof db?.execute!=="function")fail("reviewed_destination_unavailable");
 const plan=prepareReviewedBusiness(snapshot);
 if(plan.length!==84||REVIEWED_TABLES.length!==84)fail("reviewed_table_count_mismatch");
 const physical=(await query(db,"SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")).map(x=>x.name);
 const expected=new Set([...plan.map(x=>x.name),...FTS_SHADOWS]);
 const userTables=physical.filter(x=>!x.startsWith("sqlite_"));
 if(expected.size!==userTables.length||userTables.some(x=>!expected.has(x))||
   [...expected].some(x=>!userTables.includes(x)))fail("reviewed_destination_extra_or_missing_tables");
 if(userTables.some(x=>/neon_auth|fbmn_import__/.test(x)))fail("reviewed_destination_contains_auth_or_landing");
 const viewCount=(await query(db,"SELECT count(*) AS n FROM sqlite_master WHERE type='view' AND name LIKE 'fbmn_public__v_%'"))[0]?.n;
 if(BigInt(viewCount??-1)!==23n)fail("reviewed_destination_views_missing");
 const fkEnabled=(await query(db,"PRAGMA foreign_keys"))[0]?.foreign_keys;
 if(Number(fkEnabled)!==1||(await query(db,"PRAGMA foreign_key_check")).length)
  fail("reviewed_destination_fk_failed");
 let rowsCount=0;
 for(const table of plan){
  const name=quoteIdentifier(table.name),cols=table.columns.map(c=>quoteIdentifier(c.name)).join(",");
  const results=await query(db,"SELECT "+cols+" FROM "+name);
  if(results.length!==table.values.length)fail("reviewed_destination_row_count_mismatch");
  const checksum=landingChecksum(table.columns,results.map(row=>table.columns.map((_,i)=>row[i])));
  if(checksum!==table.checksum)fail("reviewed_destination_checksum_mismatch");
  if(table.sequence!==null){
   const state=(await query(db,"SELECT seq FROM sqlite_sequence WHERE name=?",[table.name]))[0]?.seq;
   if(state===undefined||BigInt(state)!==table.sequence)fail("reviewed_destination_sequence_mismatch");
  }
  rowsCount+=results.length;
 }
 const extraViews=(await query(db,"SELECT name FROM sqlite_master WHERE type='view' AND name NOT LIKE 'fbmn_public__v_%'"));
 if(extraViews.length)fail("reviewed_destination_extra_views");
 return Object.freeze({status:"verified_after_commit",business_tables:84,public_views:23,
  business_rows:rowsCount,checksum_mismatches:0,sequence_mismatches:0,
  foreign_key_violations:0,auth_tables_copied:0});
}
