/** Exact, bounded PostgreSQL reads over the already reviewed local peer SSH path.
 * User input selects a fixed report and optionally a strictly validated relation.
 * No arbitrary SQL, unreviewed functions, foreign-table reads or row exports.
 */
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {BUSINESS_SCHEMAS,isCatalogIdentifier,parseVpsDbTarget} from "./ops-vps-db-command.mjs";
import {buildLiveAcceptanceSql,parseLiveAcceptance,isLiveAcceptance} from "./ops-vps-db-acceptance.mjs";
import {sanitizeOpsReport} from "../backend/admin-api/ops-report.mjs";

const schemas="("+BUSINESS_SCHEMAS.map(x=>"'"+x+"'").join(",")+")";
const prefix="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"+
 "SET LOCAL statement_timeout='5000ms';\nSET LOCAL lock_timeout='1000ms';\nSET LOCAL search_path=pg_catalog,pg_temp;\n"+
 "DO $guard$ BEGIN IF current_database()<>'fbmn_live' OR current_user<>'postgres' OR session_user<>'postgres' OR inet_client_addr() IS NOT NULL OR current_setting('server_version_num')<>'180007' OR current_setting('transaction_read_only')<>'on' THEN RAISE EXCEPTION 'Wrong VPS read identity'; END IF; END $guard$;\n";
const fixed={
 health:"SELECT current_setting('server_version_num')::int AS server_version_num",
 schema:"SELECT n.nspname AS schema,count(*) FILTER (WHERE c.relkind IN ('r','p'))::int AS tables,count(*) FILTER (WHERE c.relkind='v')::int AS views,count(*) FILTER (WHERE c.relkind='S')::int AS sequences FROM pg_catalog.pg_namespace n LEFT JOIN pg_catalog.pg_class c ON c.relnamespace=n.oid WHERE n.nspname IN "+schemas+" GROUP BY n.nspname ORDER BY n.nspname",
 counts:"SELECT schema_name,row_count::text FROM fbmn_ops.counts() ORDER BY schema_name",
 activity:"SELECT numbackends::int AS connections,xact_commit::text,xact_rollback::text,deadlocks::text,(SELECT count(*)::text FROM pg_catalog.pg_locks WHERE database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database()) AND NOT granted) AS waiting_locks FROM pg_catalog.pg_stat_database WHERE datname=current_database()",
 session:"SELECT allowed::text,denied::text,last_allowed_epoch::text FROM fbmn_ops.session_summary()",
 tables:"SELECT n.nspname AS schema,c.relname AS table,c.relkind::text AS kind,COALESCE(s.n_live_tup,0)::text AS estimated_rows,COALESCE(s.n_dead_tup,0)::text AS estimated_dead_rows,pg_total_relation_size(c.oid)::text AS bytes FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_catalog.pg_stat_user_tables s ON s.relid=c.oid WHERE n.nspname IN "+schemas+" AND c.relkind IN ('r','p') ORDER BY n.nspname,c.relname LIMIT 501"
};
const roleGuard="DO $ops$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='fbmn_ops_live_readonly' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolinherit) THEN RAISE EXCEPTION 'Unexpected OPS role'; END IF; END $ops$;\nSET LOCAL ROLE fbmn_ops_live_readonly;\n";
export function buildVpsDbRead(target){
  const spec=parseVpsDbTarget(target);
  if(!spec)throw Error("Unsupported VPS DB read");
  if(isLiveAcceptance(target))return buildLiveAcceptanceSql(target);
  let query,guard="";
  if(Object.hasOwn(fixed,spec.check)){
    query=fixed[spec.check];
    if(spec.check==="counts"||spec.check==="session")guard=roleGuard;
  }else{
    // Only validated lowercase identifiers; no user SQL, expressions or literals.
    // Check actual relation kind before accessing a table; never query views/FDW.
    const s=spec.schema,t=spec.table;
    const where="n.nspname='"+s+"' AND c.relname='"+t+"'";
    const rel="pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace";
    if(spec.check==="count"){
      guard="DO $table$ BEGIN IF NOT EXISTS(SELECT 1 FROM "+rel+" WHERE "+where+" AND c.relkind='r' AND c.relam=(SELECT oid FROM pg_catalog.pg_am WHERE amname='heap') AND NOT c.relispartition) THEN RAISE EXCEPTION 'Expected ordinary heap table'; END IF; END $table$;\n"+
        'LOCK TABLE ONLY "'+s+'"."'+t+'" IN ACCESS SHARE MODE;\n'+
        "DO $locked$ BEGIN IF NOT EXISTS(SELECT 1 FROM "+rel+" WHERE "+where+" AND c.relkind='r' AND c.relam=(SELECT oid FROM pg_catalog.pg_am WHERE amname='heap') AND NOT c.relispartition) THEN RAISE EXCEPTION 'Table kind changed'; END IF; END $locked$;\n";
      query="SELECT '"+s+"'::text AS schema,'"+t+"'::text AS table,count(*)::text AS row_count FROM ONLY \""+s+"\".\""+t+"\"";
    }else{
      query="SELECT n.nspname AS schema,c.relname AS table,a.attnum::int AS position,a.attname AS column,tn.nspname AS type_schema,ty.typname AS type,a.attnotnull AS not_null,a.atthasdef AS has_default,EXISTS(SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p' AND a.attnum=ANY(k.conkey)) AS primary_key FROM "+rel+" JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid JOIN pg_catalog.pg_type ty ON ty.oid=a.atttypid JOIN pg_catalog.pg_namespace tn ON tn.oid=ty.typnamespace WHERE "+where+" AND c.relkind IN ('r','p','v','m','f') AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum LIMIT 501";
    }
  }
  // JSON only, one row, with explicit fields; raw stdout is never logged.
  return prefix+guard+"SELECT COALESCE(json_agg(q),'[]'::json)::text FROM ("+query+") q;\nROLLBACK;\n";
}
const integer=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const bigint=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
function exact(row,fields){
 if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).length!==fields.length||!fields.every(k=>Object.hasOwn(row,k)))throw Error("Invalid VPS DB report");
}
export function parseVpsDbRead(target,raw){
 const spec=parseVpsDbTarget(target);
 if(!spec||typeof raw!=="string"||raw.length>262144)throw Error("Invalid VPS DB report");
 let rows;
 try{rows=JSON.parse(raw);}catch{throw Error("Invalid VPS DB report");}
 if(!Array.isArray(rows)||rows.length>500)throw Error("Invalid VPS DB report");
 if(isLiveAcceptance(target))return parseLiveAcceptance(target,rows);
 if(["health","schema","counts","activity","session"].includes(spec.check)){
   // Existing five-check report contract, with exact version gate and exact fields.
   const expected={health:["server_version_num"],schema:["schema","tables","views","sequences"],counts:["schema_name","row_count"],activity:["connections","xact_commit","xact_rollback","deadlocks","waiting_locks"],session:["allowed","denied","last_allowed_epoch"]}[spec.check];
   rows.forEach(row=>exact(row,expected));
   const result=sanitizeOpsReport({target:"production",check:spec.check,latency_ms:0,rows},spec.check,"production");
   if(spec.check==="health"&&result.rows[0].server_version_num!==180007)throw Error("Invalid VPS DB report");
   return result.rows;
 }
 if(!rows.length||(spec.check==="count"&&rows.length!==1))throw Error("VPS table not found or empty catalog");
 const seen=new Set();
 for(const row of rows){
   const fields=spec.check==="tables"?["schema","table","kind","estimated_rows","estimated_dead_rows","bytes"]:spec.check==="count"?["schema","table","row_count"]:["schema","table","position","column","type_schema","type","not_null","has_default","primary_key"];
   exact(row,fields);
   if(!BUSINESS_SCHEMAS.includes(row.schema)||!isCatalogIdentifier(row.table)||
      (spec.table&&(row.schema!==spec.schema||row.table!==spec.table)))throw Error("Invalid VPS DB report");
   const id=row.schema+"."+row.table+(spec.check==="describe"?"."+row.position:"");
   if(seen.has(id))throw Error("Invalid VPS DB report");seen.add(id);
   if(spec.check==="tables"){
     if(!["r","p"].includes(row.kind)||!["estimated_rows","estimated_dead_rows","bytes"].every(k=>bigint(row[k])))throw Error("Invalid VPS DB report");
   }else if(spec.check==="count"){
     if(!bigint(row.row_count))throw Error("Invalid VPS DB report");
   }else{
     if(!integer(row.position)||row.position<1||!["column","type_schema","type"].every(k=>isCatalogIdentifier(row[k]))||
        !["not_null","has_default","primary_key"].every(k=>typeof row[k]==="boolean"))throw Error("Invalid VPS DB report");
   }
 }
 return rows;
}
// CI only uses these fixed SQL/report encoders against an isolated fixture.
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
   if(process.argv[2]==="--sql")process.stdout.write(buildVpsDbRead(process.argv[3]));
   else if(process.argv[2]==="--validate")process.stdout.write(JSON.stringify(parseVpsDbRead(process.argv[3],readFileSync(0,"utf8")))+"\n");
   else throw Error("Unsupported CLI mode");
 }catch{console.error("VPS DB read fixture rejected");process.exitCode=1;}
}
