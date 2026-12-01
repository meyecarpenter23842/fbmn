import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=name=>readFileSync(new URL("../backend/postgresql/"+name,import.meta.url),"utf8");
test("VPS acceptance is rehearsal-only and verifies structural counts without modifying data",()=>{
 const s=read("verify-rehearsal-inventory.sql");
 assert.match(s,/BEGIN READ ONLY;/);
 assert.match(s,/current_database\(\)<>'fbmn_rehearsal'/);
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
test("CEO ACL acceptance compares both expected and excess effective privileges and requires NOLOGIN",()=>{
 const s=read("verify-rehearsal-ceo-acl.sql");
 assert.match(s,/BEGIN READ ONLY;/);
 assert.match(s,/NOT rolcanlogin/);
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
