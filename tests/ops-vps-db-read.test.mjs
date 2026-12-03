import {test} from "node:test";
import assert from "node:assert/strict";
import {parseVpsDbCommand,parseVpsDbTarget} from "../scripts/ops-vps-db-command.mjs";
import {assertNoPsqlMetaCommands} from "../scripts/ops-vps-db-acceptance.mjs";
import {buildVpsDbRead,parseVpsDbRead} from "../scripts/ops-vps-db-read.mjs";
test("fixed grammar permits only approved business relation identifiers",()=>{
 for(const c of ["health","schema","counts","activity","session","tables"]){
   assert.equal(parseVpsDbCommand("/vps db "+c),"db-"+c);
   const sql=buildVpsDbRead("db-"+c);
   assert.match(sql,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
   assert.match(sql,/server_version_num'\)<>'180007'/);
   assert.match(sql,/ROLLBACK;\n$/);
 }
 assert.equal(parseVpsDbCommand("/vps db describe fbmn_admin.audit_events"),"db-describe:fbmn_admin.audit_events");
 for(const command of ["/vps db count pg_catalog.pg_authid","/vps db count neon_auth.user","/vps db count fbmn_catalog.skus\n","/vps db count fbmn_catalog.skus;select","/vps db count fbmn_catalog.\"skus\"","/vps db count  fbmn_catalog.skus","/vps db count fbmn_catalog.skus more","/vps db count fbmn_catalog.skus:more","/vps db count fbmn_catalog."+"x".repeat(64),"/vps db health extra"]){
   assert.equal(parseVpsDbCommand(command),null);
 }
 assert.equal(parseVpsDbTarget("db-count:fbmn_catalog.skus\n"),null);
 assert.throws(()=>buildVpsDbRead("db-count:pg_catalog.pg_authid"));
 const sql=buildVpsDbRead("db-count:fbmn_catalog.skus");
 assert.match(sql,/c\.relkind='r'/);
 assert.match(sql,/LOCK TABLE ONLY "fbmn_catalog"\."skus" IN ACCESS SHARE MODE/);
 assert.match(sql,/FROM ONLY "fbmn_catalog"\."skus"/);
 assert.match(buildVpsDbRead("db-counts"),/SET LOCAL ROLE fbmn_ops_live_readonly/);
});
test("reports allow numeric counts and validated catalog fields only",()=>{
 const target="db-count:fbmn_catalog.skus";
 const row={schema:"fbmn_catalog",table:"skus",row_count:"99"};
 assert.deepEqual(parseVpsDbRead(target,JSON.stringify([row])),[row]);
 for(const bad of [[{...row,password:"secret"}],[{...row,row_count:"secret"}],[{...row,table:"other"}],[{...row,row_count:"9223372036854775808"}],[row,row],[]]){
   assert.throws(()=>parseVpsDbRead(target,JSON.stringify(bad)));
 }
 const col={schema:"fbmn_admin",table:"audit_events",position:1,column:"action",type_schema:"pg_catalog",type:"text",not_null:true,has_default:false,primary_key:false};
 assert.deepEqual(parseVpsDbRead("db-describe:fbmn_admin.audit_events",JSON.stringify([col])),[col]);
 assert.throws(()=>parseVpsDbRead("db-describe:fbmn_admin.audit_events",JSON.stringify([{...col,default_value:"secret"}])));
 assert.throws(()=>parseVpsDbRead("db-describe:fbmn_admin.audit_events",JSON.stringify([{...col,column:"\nsecret"}])));
 assert.throws(()=>parseVpsDbRead("db-health",'[{"server_version_num":180008}]'));
 assert.throws(()=>parseVpsDbRead("db-health",'[{"server_version_num":180007,"secret":"x"}]'));
 assert.throws(()=>parseVpsDbRead("db-tables",JSON.stringify(Array(501).fill({}))));
 assert.deepEqual(parseVpsDbRead("db-health",'[{"server_version_num":180007}]'),[{server_version_num:180007}]);
});


test("live acceptance commands reuse reviewed schema/CEO ACL guards, never repair or expose data",()=>{
 for(const [check,expected] of [["fingerprint",{schema_categories:39}],["ceo-acl",{ceo_acl:true}]]){
   const target="db-"+check;
   assert.equal(parseVpsDbCommand("/vps db "+check),target);
   assert.equal(parseVpsDbCommand("/vps db "+check+" extra"),null);
   const sql=buildVpsDbRead(target);
   assert.match(sql,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
   assert.match(sql,/current_database\(\)<>'fbmn_live'/);
   assert.match(sql,/session_user<>'postgres'/);
   assert.match(sql,/inet_client_addr\(\) IS NOT NULL/);
   assert.match(sql,/ROLLBACK;\n$/);
   assert.doesNotMatch(sql,/current_database\(\)<>'fbmn_rehearsal'|^\\(?:if|set|endif|else|!)/m);
   assert.deepEqual(parseVpsDbRead(target,JSON.stringify([expected])),[expected]);
   for(const bad of [[],[expected,expected],[{...expected,extra:"secret"}],[{}]])assert.throws(()=>parseVpsDbRead(target,JSON.stringify(bad)));
 }
 assert.match(buildVpsDbRead("db-fingerprint"),/v_mismatch_count>0/);
 assert.match(buildVpsDbRead("db-ceo-acl"),/fbmn.ceo_acl_expect_login TO 'on'/);
 assert.match(buildVpsDbRead("db-ceo-acl"),/CEO table-level privileges differ from source/);
 assert.throws(()=>parseVpsDbRead("db-fingerprint",'[{"schema_categories":38}]'));
 assert.throws(()=>parseVpsDbRead("db-ceo-acl",'[{"ceo_acl":false}]'));
});


test("acceptance payload rejects every psql backslash, including inline pipe commands",()=>{
 const bs=String.fromCharCode(92);
 for(const text of ["SELECT 1 "+bs+"g |command","SELECT 1; "+bs+"! command",bs+"i path","SELECT '"+bs+"x'","SELECT 1;\n  "+bs+"g"])
   assert.throws(()=>assertNoPsqlMetaCommands(text),/Unexpected acceptance SQL source/);
 assert.equal(assertNoPsqlMetaCommands("SELECT 1;"),"SELECT 1;");
 const fingerprint=buildVpsDbRead("db-fingerprint");
 assert.ok(fingerprint.includes("obj|| chr(9)||def,chr(10) ORDER BY"));
 assert.ok(!fingerprint.includes(bs));
 assert.ok(!buildVpsDbRead("db-ceo-acl").includes(bs));
});


test("CEO alerts verifies the actual snapshot under the dedicated live role and returns aggregate evidence only",()=>{
 const target="db-ceo-alerts",row={owners_checked:1,snapshots_valid:1};
 assert.equal(parseVpsDbCommand("/vps db ceo-alerts"),target);
 assert.equal(parseVpsDbCommand("/vps db ceo-alerts owner"),null);
 const sql=buildVpsDbRead(target);
 assert.match(sql,/SET LOCAL ROLE fbmn_ceo_push_login/);
 assert.match(sql,/current_user<>'fbmn_ceo_push_login'/);
 assert.match(sql,/CROSS JOIN LATERAL/);
 assert.match(sql,/FROM owners fbmn_checked_owner CROSS JOIN LATERAL/);
 assert.equal((sql.match(/r\.owner_subject=fbmn_checked_owner\.auth_subject/g)||[]).length,4);
 assert.doesNotMatch(sql,/r\.owner_subject=o\.auth_subject/);
 assert.match(sql,/SELECT json_build_array\(row_to_json\(checks\)\)/);
 assert.ok(!sql.includes("$1")&&!sql.includes(String.fromCharCode(92)));
 assert.deepEqual(parseVpsDbRead(target,JSON.stringify([row])),[row]);
 for(const bad of [{...row,owner:"secret"},{owners_checked:0,snapshots_valid:0},{owners_checked:2,snapshots_valid:1}])
  assert.throws(()=>parseVpsDbRead(target,JSON.stringify([bad])));
});
