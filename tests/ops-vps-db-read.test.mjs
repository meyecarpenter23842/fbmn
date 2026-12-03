import {test} from "node:test";
import assert from "node:assert/strict";
import {parseVpsDbCommand,parseVpsDbTarget} from "../scripts/ops-vps-db-command.mjs";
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
