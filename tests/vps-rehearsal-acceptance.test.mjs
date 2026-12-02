import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=name=>readFileSync(new URL("../backend/postgresql/"+name,import.meta.url),"utf8");
test("VPS acceptance is rehearsal-only and verifies structural counts without modifying data",()=>{
 const s=read("verify-rehearsal-inventory.sql");
 assert.match(s,/BEGIN READ ONLY;/);
 assert.match(s,/current_database\(\)<>'fbmn_rehearsal'/);
 assert.match(s,/current_setting\('server_version_num'\)::int<>180007/);
 assert.match(s,/k\.convalidated/);
 assert.match(s,/('fbmn_catalog_private',46,0,14,17,0,0)/);
 assert.match(s,/IS DISTINCT FROM/);
 assert.match(s,/Unexpected local Neon Auth storage/);
 assert.match(s,/ROLLBACK;/);
 assert.doesNotMatch(s,/\b(?:GRANT|REVOKE|CREATE TABLE|DROP TABLE|ALTER TABLE)\b/);
});
test("inventory rejects extra non-system namespaces and objects in default public",()=>{
 const s=read("verify-rehearsal-inventory.sql");
 // Both the human-readable report and the enforced check must enumerate
 // namespaces independently of the allowlist, including unexpected empty ones.
 assert.equal((s.match(/WHERE n\.nspname !~ '\^pg_' AND n\.nspname<>'information_schema'/g)||[]).length,2);
 assert.equal((s.match(/FULL OUTER JOIN actual a USING\(schema_name\)/g)||[]).length,2);
 assert.equal((s.match(/\('public',0,0,0,0,0,0\)/g)||[]).length,2);
 assert.doesNotMatch(s,/WHERE n\.nspname IN \(SELECT schema_name FROM expected\)/);
 assert.match(s,/coalesce\(e\.schema_name,a\.schema_name\) AS schema_name/);
 assert.match(s,/WHERE n\.nspname='public' AND \(/);
 assert.match(s,/pg_class c WHERE c\.relnamespace=n\.oid/);
 assert.match(s,/pg_proc p WHERE p\.pronamespace=n\.oid/);
 assert.match(s,/pg_type t WHERE t\.typnamespace=n\.oid/);
 assert.match(s,/d\.refclassid='pg_namespace'::regclass AND d\.refobjid=n\.oid/);
 assert.match(s,/Unexpected objects in public schema/);
});
test("exact Neon schema fingerprint detects count-preserving object drift",()=>{
 const inventory=read("verify-rehearsal-inventory.sql");
 const s=read("verify-rehearsal-schema-fingerprint.sql");
 assert.match(inventory,/\\ir verify-rehearsal-schema-fingerprint\.sql/);
 assert.match(s,/BEGIN READ ONLY;/);
 assert.match(s,/current_database\(\)<>'fbmn_rehearsal'/);
 assert.match(s,/current_user<>'postgres'/);
 assert.match(s,/pg_get_viewdef/);
 assert.match(s,/pg_get_indexdef/);
 assert.match(s,/pg_get_constraintdef/);
 assert.match(s,/AND NOT k\.conenforced/);
 assert.match(s,/Unexpected unenforced business constraint/);
 assert.match(s,/LEFT JOIN reviewed_restored_checks rc ON rc\.schema_name=n\.nspname AND rc\.table_name=rel\.relname AND rc\.constraint_name=k\.conname/);
 assert.match(s,/k\.contype='c' AND k\.conenforced AND pg_get_constraintdef\(k\.oid,false\) COLLATE "C"=rc\.restored_ddl COLLATE "C" THEN rc\.source_ddl ELSE pg_get_constraintdef\(k\.oid,false\) END/);
 const alternatives=s.slice(s.indexOf('reviewed_restored_checks(schema_name,table_name,constraint_name,source_ddl,restored_ddl) AS ('),s.indexOf('), objects AS ('));
 assert.equal(alternatives.split('\n').filter(line=>/^ \('fbmn_catalog(?:_private)?',/.test(line)).length,6);
 assert.doesNotMatch(alternatives,/regexp_replace/);
 assert.match(s,/pg_get_functiondef/);
 // Function DDL omits the execution owner. Capture the stable role name,
 // not the OID, for every routine (including SECURITY DEFINER).
 assert.match(s,/'ddl',pg_get_functiondef\(p\.oid\),'owner',pg_get_userbyid\(p\.proowner\),'kind',p\.prokind/);
 assert.match(s,/pg_get_triggerdef/);
 assert.match(s,/WHERE t\.tgisinternal/);
 assert.match(s,/t\.tgenabled/);
 assert.match(s,/c\.relkind IN \('r','p','m','v','f','S','c'\)/);
 assert.match(s,/cc\.relkind='c'/);
 assert.match(s,/t\.typtype='c'/);
 assert.match(s,/pg_get_ruledef/);
 assert.match(s,/pg_policy/);
 assert.match(s,/pg_sequence/);
 assert.match(s,/pg_attribute/);
 // Live rehearsal exposed a PL/pgSQL record named d shadowing pg_attrdef d.
 // Prefix loop variables and keep the SQL default-expression alias separate.
 assert.match(s,/DECLARE v_schema_drift record; v_mismatch_count int := 0;/);
 assert.match(s,/FOR v_schema_drift IN/);
 assert.match(s,/LEFT JOIN pg_attrdef ad ON ad\.adrelid=a\.attrelid AND ad\.adnum=a\.attnum/);
 assert.match(s,/pg_get_expr\(ad\.adbin,ad\.adrelid\)/);
 assert.doesNotMatch(s,/\b(?:DECLARE|FOR) d\b/);
 assert.match(s,/pg_type/);
 assert.match(s,/obj\|\| E'\\t'\|\|def/);
 assert.match(s,/md5\(string_agg/);
 assert.match(s,/ORDER BY obj COLLATE "C",def COLLATE "C"/);
 assert.match(s,/current_setting\('server_version_num'\)::int<>180007/);
 assert.match(s,/FULL OUTER JOIN actual a USING \(schema_name,kind\)/);
 assert.match(s,/IS DISTINCT FROM/);
 assert.match(s,/RAISE EXCEPTION 'Rehearsal schema differs from exact Neon structural snapshot/);
 const expected=s.slice(s.indexOf("), expected(schema_name,kind,object_count,definition_md5) AS ("));
 const manifest=[...expected.matchAll(/\('(fbmn_admin|fbmn_catalog|fbmn_catalog_private|fbmn_public|futurebook)','(column|constraint|constraint_trigger|custom_type|function|index|relation|schema|sequence|rule|trigger|policy)',(\d+),'([0-9a-f]{32})'\)/g)];
 assert.equal(manifest.length,39);
 assert.equal(manifest.filter(m=>m[2]==="schema").length,5);
 // View ownership changes effective read permissions even when counts match.
 assert.match(s,/'kind',c\.relkind,'owner',pg_get_userbyid\(c\.relowner\)/);
 assert.match(s,/'schema',n\.nspname,jsonb_build_object\('owner',pg_get_userbyid\(n\.nspowner\)\)/);
 assert.match(s,/'kind',t\.typtype,'owner',pg_get_userbyid\(t\.typowner\)/);
 assert.equal(manifest.filter(m=>m[2]==="constraint_trigger").length,5);
 assert.equal(new Set(manifest.map(m=>m[1])).size,5);
 assert.ok(manifest.some(m=>m[1]==="fbmn_catalog_private"&&m[2]==="constraint"&&Number(m[3])>400));
 assert.ok(!manifest.some(m=>m[1]==="public"));
 assert.match(s,/ROLLBACK;/);
 assert.doesNotMatch(s,/\b(?:GRANT|REVOKE|CREATE TABLE|DROP TABLE|ALTER TABLE|INSERT INTO|UPDATE |DELETE FROM)\b/);
});
test("CEO ACL acceptance compares both expected and excess effective privileges and requires NOLOGIN",()=>{
 const s=read("verify-rehearsal-ceo-acl.sql");
 assert.match(s,/BEGIN READ ONLY;/);
 assert.match(s,/NOT rolcanlogin/);
 assert.match(s,/\\set ceo_acl_expect_login off/);
 assert.match(s,/v_expect_login NOT IN \('off','on'\)/);
 assert.match(s,/rolcanlogin AND v_expect_login='on'/);
 assert.match(s,/pg_auth_members WHERE member=v_role_oid/);
 assert.match(s,/login_role\.rolcanlogin AND login_role\.rolname<>'postgres'/);
 assert.match(s,/login_role\.oid<>v_role_oid/);
 for(const privilege of ["SET","USAGE","MEMBER"])
   assert.ok(s.includes("pg_has_role(login_role.oid,v_role_oid,'"+privilege+"')"));
 assert.match(s,/Unexpected login role with CEO membership/);
 assert.ok(s.indexOf("Unexpected login role with CEO membership")<s.indexOf("Unexpected CEO schema access"));
 assert.match(s,/current_setting\('server_version_num'\)::int<>180007/);
 assert.match(s,/SELECT \* FROM expected EXCEPT SELECT \* FROM actual/);
 assert.match(s,/SELECT \* FROM actual EXCEPT SELECT \* FROM expected/);
 assert.match(s,/ceo_ads_audit_id_seq/);
 assert.match(s,/has_any_column_privilege/);
 assert.match(s,/has_function_privilege/);
 assert.doesNotMatch(s,/\bGRANT\b|\bREVOKE\b|ALTER ROLE/);
});
test("diagnostic role bootstrap rejects unexpected effective data and routine rights before commit",()=>{
 const s=read("rehearsal-ops-readonly.sql");
 assert.match(s,/CREATE ROLE fbmn_ops_readonly NOLOGIN/);
 assert.match(s,/Diagnostic role has direct non-system table access/);
 assert.match(s,/Diagnostic role has sequence privileges/);
 assert.match(s,/p\.oid NOT IN \('fbmn_ops.counts\(\)'::regprocedure,'fbmn_ops.session_summary\(\)'::regprocedure\)/);
 assert.ok(s.indexOf("DO $verify$")<s.indexOf("COMMIT;"));
});

test("constraint drift diagnostics compare individual source objects and run read-only",()=>{
 const s=read("diagnose-rehearsal-constraint-drift.sql");
 assert.match(s,/BEGIN READ ONLY;/);
 assert.match(s,/current_setting\('server_version_num'\)::int<>180007/);
 assert.match(s,/FULL OUTER JOIN actual a USING \(schema_name,obj\)/);
 assert.match(s,/e\.definition_md5 IS DISTINCT FROM a\.definition_md5/);
 assert.match(s,/LIMIT 50;/);
 assert.match(s,/ROLLBACK;/);
 const rows=s.split("\n").filter(line=>/^ \('fbmn_(catalog|catalog_private)','.*','[a-f0-9]{32}'\),?$/.test(line));
 assert.equal(rows.length,691);
 assert.equal(rows.filter(line=>line.startsWith(" ('fbmn_catalog',")).length,94);
 assert.equal(rows.filter(line=>line.startsWith(" ('fbmn_catalog_private',")).length,597);
 assert.equal(new Set(rows).size,691);
});


test("VPS mutation verifier is socket-only, exact PG/DB and rollback-only, with independent real fixtures",()=>{
 const s=readFileSync(new URL("../backend/postgresql/verify-rehearsal-mutations.sql",import.meta.url),"utf8");
 assert.match(s,/\\set ON_ERROR_STOP on/);
 assert.match(s,/current_database\(\)<>'fbmn_rehearsal'/);
 assert.match(s,/session_user<>'postgres'/);
 assert.match(s,/inet_client_addr\(\) IS NOT NULL/);
 assert.match(s,/current_setting\('server_version_num'\)::int<>180007/);
 assert.ok(s.indexOf("\\ir verify-rehearsal-schema-fingerprint.sql")<s.indexOf("\\ir verify-rehearsal-neon-auth.sql"));
 assert.ok(s.indexOf("\\ir verify-rehearsal-neon-auth.sql")<s.indexOf("LOCK TABLE"));
 assert.match(s,/SET LOCAL lock_timeout='1000ms'/);
 assert.match(s,/SET LOCAL ROLE fbmn_admin_http_staging/);
 assert.match(s,/SET LOCAL ROLE neondb_owner/);
 assert.match(s,/u\.id::text IS DISTINCT FROM v_staff/);
 assert.match(s,/NOT EXISTS\(SELECT 1 FROM futurebook\.user_access/);
 assert.match(s,/r\.status IN \('pending','approved','active'\)/);
 assert.match(s,/SQLSTATE '40001'/);
 assert.match(s,/SQLSTATE '42501'/);
 assert.match(s,/SQLERRM<>'Requester cannot approve own request'/);
 assert.match(s,/SQLERRM<>'A separate approved customer request is required'/);
 assert.match(s,/v_until IS DISTINCT FROM now\(\)\+interval '30 minutes'/);
 assert.match(s,/ROLLBACK;\s*-- The only allowed non-transactional side effect/);
 assert.match(s,/\\gset before_/);
 assert.match(s,/\\gset after_/);
 assert.match(s,/:'before_fingerprint'=:'after_fingerprint' AS rollback_same/);
 assert.match(s,/Mutation acceptance incomplete/);
 assert.doesNotMatch(s,/^\s*COMMIT\s*;/mi);
 assert.doesNotMatch(s,/\b(?:ALTER ROLE|GRANT |REVOKE |setval\(|CREATE ROLE|DROP TABLE)\b/i);
 // The identical fingerprint expression must be used before and after rollback.
 const fingerprints=[...s.matchAll(/SELECT md5\(concat_ws\('\|',[\s\S]*?\)\) AS fingerprint/g)].map(m=>m[0]);
 assert.equal(fingerprints.length,2);
 assert.equal(fingerprints[0],fingerprints[1]);
});
