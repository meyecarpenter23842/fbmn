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
 assert.match(sql,/has_sequence_privilege\(reader,c\.oid,'SELECT,USAGE,UPDATE'\)/);
 assert.match(sql,/has_schema_privilege\(reader,n\.oid,'USAGE'\) AND has_function_privilege\(reader,p\.oid,'EXECUTE'\)/);
 assert.match(sql,/has_database_privilege\(reader,current_database\(\),'CREATE'\)/);
 assert.match(sql,/has_schema_privilege\(reader,n\.oid,'CREATE'\)/);
 assert.match(sql,/COMMIT;/);
});
