/** Fixed live checks adapted only from the existing reviewed rehearsal SQL.
 * Never regenerate the expected fingerprints or change a role. Fail closed if
 * a reviewed source anchor changes; a new verifier needs a new review.
 */
import {readFileSync} from "node:fs";
import {CEO_ALERTS_SNAPSHOT_SQL} from "../apps/ceo/gateway/lib/ceo-alerts-snapshot.mjs";
const source=name=>readFileSync(new URL("../backend/postgresql/"+name,import.meta.url),"utf8");
const targets=new Set(["db-fingerprint","db-ceo-acl","db-ceo-alerts"]);
export const isLiveAcceptance=target=>targets.has(target);
function once(text,from,to){
 if(text.split(from).length!==2)throw Error("Unexpected acceptance SQL source");
 return text.replace(from,to);
}
const guard=`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL lock_timeout='1s';
SET LOCAL search_path=pg_catalog,public,pg_temp;
DO $live_guard$ BEGIN
 IF current_database()<>'fbmn_live' OR current_user<>'postgres' OR session_user<>'postgres'
 OR inet_client_addr() IS NOT NULL OR current_setting('server_version_num')<>'180007'
 OR current_setting('transaction_read_only')<>'on' THEN
  RAISE EXCEPTION 'Wrong live acceptance identity';
 END IF;
END $live_guard$;
`;
// The two fingerprint escape literals are converted to equivalent chr() calls.
// No backslash is necessary in the final payload; reject all, including quoted
// ones, rather than attempting to duplicate psql's client-side lexer.
export function assertNoPsqlMetaCommands(sql){
 if(typeof sql!=="string"||sql.includes(String.fromCharCode(92)))throw Error("Unexpected acceptance SQL source");
 return sql;
}
export function buildLiveAcceptanceSql(target){
 if(!isLiveAcceptance(target))throw Error("Unsupported VPS DB read");
 if(target==="db-ceo-alerts"){
  // The snapshot itself aliases outsourcing_requests as o. Use a distinct
  // outer alias so its nested predicate cannot capture the owner parameter.
  const query=CEO_ALERTS_SNAPSHOT_SQL.replaceAll("$1","fbmn_checked_owner.auth_subject");
  return assertNoPsqlMetaCommands(guard+`SET LOCAL statement_timeout='15s';
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL ROLE fbmn_ceo_push_login;
DO $role$ BEGIN
 IF current_user<>'fbmn_ceo_push_login' OR session_user<>'postgres' OR current_setting('transaction_read_only')<>'on' THEN
  RAISE EXCEPTION 'Wrong CEO read-only identity';
 END IF;
END $role$;
WITH owners AS MATERIALIZED (
 SELECT auth_subject FROM fbmn_admin.principals WHERE enabled AND role::text='owner'
), snapshots AS MATERIALIZED (
 SELECT s.* FROM owners fbmn_checked_owner CROSS JOIN LATERAL (${query}) s
), checks AS (
 SELECT (SELECT count(*) FROM owners)::int AS owners_checked,
  count(*) FILTER (WHERE chat_count::numeric BETWEEN 0 AND 9007199254740991
    AND mail_count::numeric BETWEEN 0 AND 9007199254740991
    AND contact::numeric BETWEEN 0 AND 9007199254740991
    AND outsourcing::numeric BETWEEN 0 AND 9007199254740991
    AND delayed_push::numeric BETWEEN 0 AND 9007199254740991
    AND chat_count::numeric+mail_count::numeric+contact::numeric+outsourcing::numeric<=9007199254740991
    AND cardinality(chat_ids)=least(chat_count::numeric,200)
    AND cardinality(mail_ids)=least(mail_count::numeric,200)
    AND array_position(chat_ids,NULL) IS NULL AND array_position(mail_ids,NULL) IS NULL
    AND array_position(chat_ids,'') IS NULL AND array_position(mail_ids,'') IS NULL)::int AS snapshots_valid
 FROM snapshots
)
SELECT json_build_array(row_to_json(checks))::text FROM checks;
ROLLBACK;
`);
 }
 const schema=target==="db-fingerprint";
 let sql=source(schema?"verify-rehearsal-schema-fingerprint.sql":"verify-rehearsal-ceo-acl.sql");
 sql=once(sql,"current_database()<>'fbmn_rehearsal'","current_database()<>'fbmn_live'");
 sql=once(sql,"BEGIN READ ONLY;",guard);
 if(schema){
  sql=once(sql,"obj|| E'\\t'||def,E'\\n' ORDER BY","obj|| chr(9)||def,chr(10) ORDER BY");
 }else{
  sql=once(sql,"\\set ON_ERROR_STOP on\n\\if :{?ceo_acl_expect_login}\n\\else\n\\set ceo_acl_expect_login off\n\\endif\n","");
  sql=once(sql,"SET LOCAL fbmn.ceo_acl_expect_login TO :'ceo_acl_expect_login';","SET LOCAL fbmn.ceo_acl_expect_login TO 'on';");
 }
 assertNoPsqlMetaCommands(sql);
 return once(sql,"ROLLBACK;",(schema?"SELECT '[{\"schema_categories\":39}]';":"SELECT '[{\"ceo_acl\":true}]';")+"\nROLLBACK;");
}
export function parseLiveAcceptance(target,rows){
 if(!isLiveAcceptance(target)||!Array.isArray(rows)||rows.length!==1)throw Error("Invalid VPS DB report");
 const row=rows[0];
 if(target==="db-ceo-alerts"){
  if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).sort().join(",")!=="owners_checked,snapshots_valid"||
   !Number.isSafeInteger(row.owners_checked)||row.owners_checked<1||row.owners_checked>100||
   row.snapshots_valid!==row.owners_checked)throw Error("Invalid VPS DB report");
  return rows;
 }
 const key=target==="db-fingerprint"?"schema_categories":"ceo_acl";
 if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).length!==1||
 !Object.hasOwn(row,key)||row[key]!== (target==="db-fingerprint"?39:true))throw Error("Invalid VPS DB report");
 return rows;
}
