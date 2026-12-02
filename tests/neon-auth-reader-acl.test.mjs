import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const sql=readFileSync(new URL("../backend/postgresql/neon-auth-reader.prepare.sql",import.meta.url),"utf8");
test("Neon Auth reader grants only the four identity columns; guards cover every non-system namespace",()=>{
 assert.match(sql,/GRANT SELECT \(id, name, email, "emailVerified"\) ON neon_auth\."user" TO fbmn_vps_auth_reader;/);
 assert.match(sql,/CREATE ROLE fbmn_vps_auth_reader NOLOGIN NOINHERIT NOSUPERUSER/);
 assert.doesNotMatch(sql,/n\.nspname IN \(/);
 assert.equal((sql.match(/n\.nspname !~ '\^pg_' AND n\.nspname <> 'information_schema'/g)||[]).length,4);
 assert.match(sql,/has_any_column_privilege\(reader,c\.oid,'SELECT'\)/);
 assert.match(sql,/WITH seq AS MATERIALIZED \(\s*SELECT c\.oid FROM pg_class c JOIN pg_namespace n ON n\.oid=c\.relnamespace\s*WHERE n\.nspname !~ '\^pg_' AND n\.nspname <> 'information_schema' AND c\.relkind='S'\)\s*SELECT 1 FROM seq WHERE has_sequence_privilege\(reader,oid,'SELECT,USAGE,UPDATE'\)/);
 assert.equal((sql.match(/has_sequence_privilege\(/g)||[]).length,1);
 assert.match(sql,/has_schema_privilege\(reader,n\.oid,'USAGE'\) AND has_function_privilege\(reader,p\.oid,'EXECUTE'\)/);
 assert.match(sql,/has_database_privilege\(reader,current_database\(\),'CREATE'\)/);
 assert.match(sql,/has_schema_privilege\(reader,n\.oid,'CREATE'\)/);
 assert.match(sql,/COMMIT;/);
});

import {resolveNeonAuthProduction} from '../scripts/resolve-neon-auth-production.mjs';
const project='lively-paper-20200386';
const branch={id:'br-live-test',project_id:project,name:'production',primary:true,default:true,current_state:'ready'};
const endpoint={id:'ep-live-test',project_id:project,branch_id:branch.id,type:'read_write',disabled:false,
  host:'ep-live-test.region.neon.tech',hosts:{read_write_host:'ep-live-test.region.neon.tech'}};
const response=payload=>({ok:true,json:async()=>payload});
function fake(branches=[branch],endpoints=[endpoint]) {
 return async(url,opts)=>{
  assert.equal(opts.method,'GET');
  assert.equal(opts.redirect,'error');
  assert.match(url,/^https:\/\/console\.neon\.tech\/api\/v2\/projects\/lively-paper-20200386\//);
  if(url.includes('/endpoints')) {
   assert.ok(url.endsWith('/branches/br-live-test/endpoints'));
   return response({endpoints});
  }
  return response({branches});
 };
}
test('Auth endpoint resolver verifies exact live default primary production and direct compute',async()=>{
 const result=await resolveNeonAuthProduction({apiKey:'fake-test-only',fetchImpl:fake()});
 assert.equal(result.host,endpoint.host);
 assert.equal(result.branch_id,branch.id);
});
test('Auth endpoint resolver fails closed for renamed/ancestor/nonprimary, cross-branch, disabled or pooled endpoint',async()=>{
 for(const branches of [[{...branch,name:'ancestor'}],[{...branch,primary:false}],[{...branch,default:false}], [branch,branch]]) {
  await assert.rejects(resolveNeonAuthProduction({apiKey:'fake-test-only',fetchImpl:fake(branches)}));
 }
 for(const endpoints of [[{...endpoint,branch_id:'br-ancestor'}],[{...endpoint,disabled:true}],[endpoint,endpoint],[{...endpoint,host:'ep-live-test-pooler.region.neon.tech',hosts:{read_write_host:'ep-live-test-pooler.region.neon.tech'}}]]) {
  await assert.rejects(resolveNeonAuthProduction({apiKey:'fake-test-only',fetchImpl:fake([branch],endpoints)}));
 }
});
test('Auth bridge requires fresh explicit verified production host and branch; TLS remains verify-full',()=>{
 const bridge=readFileSync(new URL('../backend/postgresql/rehearsal-neon-auth-bridge.sql',import.meta.url),'utf8');
 const verify=readFileSync(new URL('../backend/postgresql/verify-rehearsal-neon-auth.sql',import.meta.url),'utf8');
 assert.match(bridge,/host :'neon_auth_host'/);
 assert.match(bridge,/COMMENT ON SERVER fbmn_neon_auth IS :'neon_auth_branch_id'/);
 assert.match(bridge,/sslmode 'verify-full'/);
 assert.doesNotMatch(bridge,/host 'ep-[a-z0-9-]+\./);
 assert.match(verify,/'host='\|\|current_setting\('fbmn\.verified_auth_host'\)/);
 for(const option of ['connect_timeout=3','dbname=neondb','port=5432','sslmode=verify-full','sslrootcert=/etc/ssl/certs/ca-certificates.crt','truncatable=false','updatable=false']) {
  assert.ok(verify.includes("'"+option+"'"),option);
 }
 assert.match(verify,/IS DISTINCT FROM ARRAY\['schema_name=neon_auth','table_name=user'\]/);
 assert.match(verify,/a\.attfdwoptions/);
 assert.match(verify,/IS DISTINCT FROM ARRAY\['password','user'\]/);
 assert.match(verify,/o\.option_value='fbmn_vps_auth_reader'/);
 assert.ok(verify.indexOf("Unexpected Auth FDW mapping options")<verify.indexOf("SET LOCAL ROLE neondb_owner;"));
 assert.match(verify,/obj_description\(s\.oid,'pg_foreign_server'\)=current_setting\('fbmn\.verified_auth_branch'\)/);
});

test('Auth FDW rejects direct/transitive SET and inherited owner membership and mismatched source collation before reads',()=>{
 const bridge=readFileSync(new URL('../backend/postgresql/rehearsal-neon-auth-bridge.sql',import.meta.url),'utf8');
 const verify=readFileSync(new URL('../backend/postgresql/verify-rehearsal-neon-auth.sql',import.meta.url),'utf8');
 for(const script of [bridge,verify]) {
  assert.match(script,/r\.rolcanlogin AND r\.rolname<>'postgres'/);
  for(const privilege of ['SET','USAGE','MEMBER']) assert.ok(script.includes("'"+privilege+"')"),privilege);
  assert.match(script,/pg_has_role\(r\.oid,/);
  assert.match(script,/d\.datlocprovider='b' AND d\.datlocale='C\.UTF-8'/);
  assert.match(script,/d\.datcollversion='1' AND pg_database_collation_actual_version\(d\.oid\)='1'/);
 }
 assert.match(verify,/a\.attcollation='pg_catalog\."default"'::regcollation/);
 assert.match(verify,/cl\.collprovider='d' AND cl\.collisdeterministic/);
 assert.match(verify,/'email:text:true:pg_catalog\.default'/);
 assert.ok(bridge.indexOf('Unexpected login role with Auth FDW owner membership')<bridge.indexOf('CREATE SERVER'));
 for(const message of ['Unexpected login role with Auth FDW owner membership','Auth FDW database default collation differs','Unexpected Auth FDW column definition']) {
  assert.ok(verify.indexOf(message)>0 && verify.indexOf(message)<verify.indexOf('SET LOCAL ROLE neondb_owner;'),message);
 }
});

test('Rehearsal FDW helper ACL is hardened at bootstrap and checked before remote reads',()=>{
 const harden=readFileSync(new URL('../backend/postgresql/harden-rehearsal-fdw-acl.sql',import.meta.url),'utf8');
 const bridge=readFileSync(new URL('../backend/postgresql/rehearsal-neon-auth-bridge.sql',import.meta.url),'utf8');
 const verify=readFileSync(new URL('../backend/postgresql/verify-rehearsal-neon-auth.sql',import.meta.url),'utf8');
 assert.match(harden,/\\set ON_ERROR_STOP on/);
 assert.match(harden,/current_database\(\)<>'fbmn_rehearsal'/);
 assert.match(harden,/session_user<>'postgres'/);
 assert.match(harden,/inet_client_addr\(\) IS NOT NULL/);
 assert.match(harden,/current_setting\('server_version_num'\)::int<>180007/);
 for(const signature of ['postgres_fdw_handler()','postgres_fdw_validator(text[],oid)','postgres_fdw_disconnect(text)','postgres_fdw_disconnect_all()','postgres_fdw_get_connections(boolean)']) {
  assert.ok(harden.includes("to_regprocedure('public."+signature+"')"));
  assert.ok(harden.includes('public.'+signature));
 }
 assert.match(harden,/v_actual IS DISTINCT FROM ARRAY\(SELECT unnest\(v_expected\) ORDER BY 1\)/);
 assert.match(harden,/d\.deptype='e'/);
 assert.match(harden,/a\.grantee NOT IN \(0,v_owner\)/);
 assert.match(harden,/REVOKE EXECUTE ON FUNCTION[\s\S]+?FROM PUBLIC;/);
 assert.match(harden,/a\.grantee<>v_owner/);
 assert.doesNotMatch(harden,/^\s*(?:COMMIT|CREATE USER MAPPING|ALTER SERVER|GRANT |DROP )/mi);
 assert.ok(bridge.indexOf("CREATE EXTENSION IF NOT EXISTS postgres_fdw WITH SCHEMA public;")<bridge.indexOf("\\ir harden-rehearsal-fdw-acl.sql"));
 assert.ok(bridge.indexOf("\\ir harden-rehearsal-fdw-acl.sql")<bridge.indexOf("CREATE SERVER"));
 assert.match(verify,/Unexpected postgres_fdw routine grants/);
 assert.ok(verify.indexOf("Unexpected postgres_fdw routine grants")<verify.indexOf("SET LOCAL ROLE neondb_owner;"));
});
