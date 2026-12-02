import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const path=fileURLToPath(new URL("../backend/postgresql/prepare-live-auth-bridge.py",import.meta.url));
test("live Auth preparation reuses exact reviewed SQL, isolated target and private in-memory mapping",()=>{
 const code=String.raw`
import runpy,sys,base64
m=runpy.run_path(sys.argv[1])
payload=base64.b64encode(b"fixture-password-not-real").decode()
source=m["source_sql"]()
assert source.count("current_database() <> 'fbmn_rehearsal'")==1
assert source.index("RESET ROLE;")<source.index("SELECT 'FBMN_MAPPING:'")<source.index("ROLLBACK;")
assert m["decode_source_output"]("5\n0\n4\nFBMN_MAPPING:"+payload+"\n")==payload
for bad in ["5\n1\n4\nFBMN_MAPPING:"+payload,"0\n0\n4\nFBMN_MAPPING:"+payload,
 "5\n0\n0\nFBMN_MAPPING:"+payload,"5\n0\n4\nFBMN_MAPPING:!!!","5\n0\n4\nFBMN_MAPPING:"+payload+"\nextra"]:
 try: m["decode_source_output"](bad)
 except (ValueError,UnicodeError): pass
 else: raise AssertionError("accepted invalid source")
sql=m["live_sql"](payload)
assert sql.count("current_database() <> 'fbmn_live'")==3
assert "current_database()<>'fbmn_live'" in sql
assert "current_database() <> 'fbmn_rehearsal'" not in sql
assert sql.count("\nBEGIN;\n")==1 and sql.count("\nCOMMIT;\n")==1
assert sql.count("BEGIN READ ONLY;")==1 and sql.count("ROLLBACK;")==1
assert sql.index("ALTER DATABASE fbmn_live ALLOW_CONNECTIONS false")<sql.index("\nBEGIN;\n")<sql.index("Exact Neon schema fingerprint PASS")<sql.index("CREATE EXTENSION")
assert sql.index("\nCOMMIT;\n")<sql.index("BEGIN READ ONLY;")<sql.index("LIVE_AUTH_COMMITTED")
assert "ALLOW_CONNECTIONS true" not in sql
assert sql.count("AND datallowconn) THEN")==2
assert "AND NOT datallowconn) THEN" in sql
assert "pg_try_advisory_lock(812073421,132)" in sql
assert "pg_prepared_xacts" in sql
assert "ALLOW_CONNECTIONS true" in m["REOPEN_SQL"] and "NOT datallowconn" in m["REOPEN_SQL"]
assert "\\ir harden-rehearsal-fdw-acl.sql" not in sql
assert sql.index("has_database_privilege(oid,current_database(),'CONNECT')")<sql.index("CREATE EXTENSION")
assert sql.index("REVOKE EXECUTE ON FUNCTION public.postgres_fdw_handler()")<sql.index("COPY pg_temp")
assert sql.index("SET LOCAL log_statement='none'")<sql.index(payload)
assert sql.count(payload)==1 and "fixture-password-not-real" not in sql
assert "FROM STDIN;\n"+payload+"\n\\.\n" in sql
assert sql.index("CREATE USER MAPPING FOR neondb_owner")<sql.index("Auth FDW local security configuration PASS")<sql.index("Live candidate Auth identity/staff acceptance failed")<sql.index("\nCOMMIT;\n")
assert sql.rindex("Auth FDW local security configuration PASS")>sql.index("\nCOMMIT;\n")
assert "GRANT CONNECT" not in sql and "ALTER ROLE" not in sql
try: m["live_target"]("SELECT 1;")
except ValueError: pass
else: raise AssertionError("accepted changed guard")
`;
 const r=spawnSync("python3",["-B","-c",code,path],{encoding:"utf8"});
 assert.equal(r.status,0,r.stderr);
});
