// DB04 allowlist: source PostgreSQL VIEW definitions captured read-only from
// the reviewed production branch, plus exact SQLite view SQL and column order.
// Do not rely on a 23-view COUNT: a changed WHERE can leak unpublished records.
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";

const source=JSON.parse(await readFile(new URL("./public-view-source-baseline.json",import.meta.url),"utf8"));
const columns=JSON.parse(await readFile(new URL("./public-view-inventory.json",import.meta.url),"utf8"));
const ddl=await readFile(new URL("./migrations/011-public-views.sql",import.meta.url),"utf8");
const sourceViews=Object.entries(source.views);
const expectedNames=Object.keys(columns.views).sort();
const fail=code=>{throw Error(code);};
const expectedSQLite=new Map();
for(const m of ddl.matchAll(/CREATE VIEW (fbmn_public__v_[a-z0-9_]+) AS[\s\S]*?;/g)){
 if(expectedSQLite.has(m[1]))fail("reviewed_public_view_baseline_duplicate");
 expectedSQLite.set(m[1],m[0].replace(/;\s*$/,"").trim());
}
if(sourceViews.length!==23||expectedNames.length!==23||expectedSQLite.size!==23||
 sourceViews.some(([name,v])=>!expectedNames.includes(name)||!v?.definition||
   createHash("md5").update(v.definition).digest("hex")!==v.pg_md5)||
 expectedNames.some(name=>!expectedSQLite.has("fbmn_public__"+name)))
 fail("reviewed_public_view_baseline_invalid");

export function verifySourcePublicViews(snapshot){
 const objects=snapshot?.metadata?.objects;
 if(!Array.isArray(objects))fail("reviewed_source_views_missing");
 const candidate=objects.filter(v=>v?.schema_name==="fbmn_public"&&v.kind==="view");
 if(candidate.length!==23)fail("reviewed_source_views_mismatch");
 const seen=new Set();
 for(const view of candidate){
  const saved=source.views[view.name];
  if(!saved||seen.has(view.name)||typeof view.definition!=="string"||
    view.definition!==saved.definition)
   fail("reviewed_source_views_mismatch");
  seen.add(view.name);
 }
 if(seen.size!==sourceViews.length)fail("reviewed_source_views_mismatch");
 return {views:23};
}
export async function verifyDestinationPublicViews(db){
 if(typeof db?.execute!=="function")fail("reviewed_destination_unavailable");
 const {rows}=await db.execute("SELECT name,sql FROM sqlite_master WHERE type='view' ORDER BY name");
 if(rows.length!==23)fail("reviewed_destination_views_missing");
 const seen=new Set();
 for(const row of rows){
  if(seen.has(row.name)||!expectedSQLite.has(row.name))
   fail("reviewed_destination_views_missing");
  seen.add(row.name);
  if(typeof row.sql!=="string"||row.sql.trim()!==expectedSQLite.get(row.name))
   fail("reviewed_destination_view_definition_mismatch");
  const result=await db.execute("SELECT * FROM "+row.name+" LIMIT 0");
  const name=row.name.slice("fbmn_public__".length);
  const expected=columns.views[name].map(c=>c.name);
  if(JSON.stringify(result.columns)!==JSON.stringify(expected))
   fail("reviewed_destination_view_columns_mismatch");
 }
 if(seen.size!==23)fail("reviewed_destination_views_missing");
 return {views:23};
}
