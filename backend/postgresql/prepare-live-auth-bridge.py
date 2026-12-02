#!/usr/bin/env python3
"""Prepare the isolated live candidate using the reviewed rehearsal Auth SQL.
Run as local postgres on the VPS only, with fresh connector-verified Neon host
and branch. No password is requested, printed, persisted, or passed in argv.
Does not grant application CONNECT, change any role, or switch traffic.
"""
import base64
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCE = "fbmn_rehearsal"
TARGET = "fbmn_live"
# All target connections (including local postgres) are fenced during the
# fingerprint, DDL, Auth acceptance and commit. Only the already connected
# local postgres session survives. A deliberate superuser override outside
# this tool is beyond the trust boundary; never run concurrent DBA operations.
LOCAL_GUARD = """
DO $live_prepare$
BEGIN
 PERFORM pg_stat_clear_snapshot();
 IF current_database()<>'fbmn_live' OR current_user<>'postgres'
    OR session_user<>'postgres' OR inet_client_addr() IS NOT NULL
    OR current_setting('server_version_num')::int<>180007
    OR NOT EXISTS (SELECT 1 FROM pg_database
      WHERE datname=current_database() AND datdba=(SELECT oid FROM pg_roles WHERE rolname='postgres'))
    OR EXISTS (SELECT 1 FROM pg_roles WHERE rolcanlogin AND rolname<>'postgres'
      AND has_database_privilege(oid,current_database(),'CONNECT'))
    OR EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
      AND pid<>pg_backend_pid())
    OR EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=current_database())
    OR EXISTS (SELECT 1 FROM pg_database WHERE datname=current_database() AND datallowconn) THEN
  RAISE EXCEPTION 'Live candidate must be isolated on the trusted local PostgreSQL socket';
 END IF;
END
$live_prepare$;
"""
# Preflight while the target is still connectable. The session advisory lock
# serializes this tool, and the external database connection fence (not the
# advisory lock alone) prevents newly connecting uncooperative clients.
PRE_FENCE = LOCAL_GUARD.replace(
    "AND datallowconn) THEN", "AND NOT datallowconn) THEN"
).replace(
    "OR EXISTS (SELECT 1 FROM pg_prepared_xacts",
    "OR NOT pg_try_advisory_lock(812073421,132)\n    OR EXISTS (SELECT 1 FROM pg_prepared_xacts"
)
FENCE_COMMAND = r"""
\! /usr/bin/psql -X -qAt -w -h /var/run/postgresql -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "SET lock_timeout='10s'; ALTER DATABASE fbmn_live ALLOW_CONNECTIONS false;"
\if :SHELL_ERROR
DO $fence_failed$ BEGIN RAISE EXCEPTION 'Live database connection fence failed'; END $fence_failed$;
\endif
"""
# Only a verified successful commit and post-commit readback allow reopening
# the local candidate. On interruption or any uncertain result, keep the
# connection fence in place for explicit DBA inspection; never auto-recover.
REOPEN_SQL = """
BEGIN;
SET LOCAL lock_timeout='10s';
SELECT pg_stat_clear_snapshot();
DO $reopen$
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres'
    OR session_user<>'postgres' OR inet_client_addr() IS NOT NULL
    OR current_setting('server_version_num')::int<>180007
    OR NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='fbmn_live'
      AND NOT datallowconn AND datdba=(SELECT oid FROM pg_roles WHERE rolname='postgres'))
    OR EXISTS (SELECT 1 FROM pg_roles WHERE rolcanlogin AND rolname<>'postgres'
      AND has_database_privilege(oid,'fbmn_live','CONNECT'))
    OR EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname='fbmn_live')
    OR EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database='fbmn_live') THEN
  RAISE EXCEPTION 'Live candidate cannot be safely reopened';
 END IF;
END
$reopen$;
ALTER DATABASE fbmn_live ALLOW_CONNECTIONS true;
COMMIT;
"""
# Use the existing mapping on the same trusted server, not an API password,
# owner credential or a new reader. Only the result of this SQL is captured
# into the local process; it never enters an issue, console, or file.
MAPPING_QUERY = """
SELECT 'FBMN_MAPPING:'||replace(encode(convert_to(o.option_value,'UTF8'),'base64'),E'\\n','')
FROM pg_user_mapping m JOIN pg_foreign_server s ON s.oid=m.umserver
JOIN pg_roles r ON r.oid=m.umuser
CROSS JOIN LATERAL pg_options_to_table(m.umoptions) o
WHERE s.srvname='fbmn_neon_auth' AND r.rolname='neondb_owner'
 AND o.option_name='password'
 AND obj_description(s.oid,'pg_foreign_server')=current_setting('fbmn.verified_auth_branch')
 AND EXISTS (SELECT 1 FROM pg_options_to_table(m.umoptions) u
   WHERE u.option_name='user' AND u.option_value='fbmn_vps_auth_reader');
"""
# Base64 is only transport escaping, not encryption. The payload stays in
# pipes/process memory, with COPY data instead of SQL literals/arguments.
# Suppress session statement/error logging before transferring the payload.
# The trusted local superuser is the only permitted login on the target.
MAPPING_SQL = """
SET LOCAL log_statement='none';
SET LOCAL log_min_duration_statement=-1;
SET LOCAL log_min_duration_sample=-1;
SET LOCAL log_transaction_sample_rate=0;
SET LOCAL log_duration=off;
SET LOCAL log_min_error_statement='panic';
SET LOCAL log_min_messages='panic';
CREATE TEMP TABLE fbmn_mapping_input (encoded text NOT NULL) ON COMMIT DROP;
COPY pg_temp.fbmn_mapping_input(encoded) FROM STDIN;
"""
MAPPING_END = r"""\.
DO $mapping$
DECLARE secret text;
BEGIN
 IF (SELECT count(*) FROM pg_temp.fbmn_mapping_input)<>1 THEN
  RAISE EXCEPTION 'Invalid private mapping payload';
 END IF;
 SELECT convert_from(decode(encoded,'base64'),'UTF8') INTO STRICT secret
 FROM pg_temp.fbmn_mapping_input;
 IF length(secret)<1 THEN RAISE EXCEPTION 'Missing private mapping'; END IF;
 BEGIN
  EXECUTE format('CREATE USER MAPPING FOR neondb_owner SERVER fbmn_neon_auth OPTIONS (user %L,password %L)',
   'fbmn_vps_auth_reader',secret);
 EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Private Auth mapping installation failed';
 END;
END
$mapping$;
DROP TABLE pg_temp.fbmn_mapping_input;
"""
AUTH_ASSERT = """
SET LOCAL ROLE neondb_owner;
DO $auth_check$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM neon_auth."user")
 OR NOT EXISTS (SELECT 1 FROM fbmn_admin.principals WHERE enabled AND role::text='owner')
 OR EXISTS (SELECT 1 FROM fbmn_admin.principals p
  WHERE NOT EXISTS (SELECT 1 FROM neon_auth."user" u WHERE u.id::text=p.auth_subject))
 OR NOT EXISTS (SELECT 1 FROM fbmn_admin.principals p
  CROSS JOIN LATERAL jsonb_array_elements(fbmn_admin.user01_list_staff(p.auth_subject)) v
  WHERE p.enabled AND p.role::text='owner') THEN
  RAISE EXCEPTION 'Live candidate Auth identity/staff acceptance failed';
 END IF;
END
$auth_check$;
RESET ROLE;
"""
def once(s, old, new):
    if s.count(old) != 1:
        raise ValueError("Reviewed SQL shape changed")
    return s.replace(old, new, 1)

def read(name):
    return (ROOT / name).read_text(encoding="utf-8")

def live_target(sql):
    # Only change the exact guarded database predicate, never a global
    # replace of role names, server options, source data or ACL expressions.
    pattern = r"current_database\(\)(\s*<>\s*)'fbmn_rehearsal'"
    out, count = re.subn(pattern, r"current_database()\1'fbmn_live'", sql)
    if count != 1:
        raise ValueError("Reviewed rehearsal target guard changed")
    return out

def source_sql():
    sql = read("verify-rehearsal-neon-auth.sql")
    return once(sql, "ROLLBACK;", MAPPING_QUERY + "\nROLLBACK;")

def decode_source_output(stdout):
    lines = stdout.strip().splitlines()
    if len(lines) != 4 or not all(x.isdecimal() for x in lines[:3]):
        raise ValueError("Unexpected source acceptance output")
    if int(lines[0]) < 1 or int(lines[1]) != 0 or int(lines[2]) < 1:
        raise ValueError("Source Auth identity acceptance failed")
    if not lines[3].startswith("FBMN_MAPPING:"):
        raise ValueError("Missing existing private mapping")
    payload = lines[3].split(":", 1)[1]
    secret = base64.b64decode(payload, validate=True)
    if not secret or len(secret) > 4096 or b"\0" in secret:
        raise ValueError("Invalid existing private mapping")
    secret.decode("utf-8")
    return payload

def live_sql(payload):
    if not re.fullmatch(r"[A-Za-z0-9+/]+={0,2}", payload):
        raise ValueError("Invalid private mapping encoding")
    # Inline the exact hardening include because psql receives a pipe.
    harden = live_target(read("harden-rehearsal-fdw-acl.sql"))
    bridge = live_target(read("rehearsal-neon-auth-bridge.sql"))
    bridge = once(bridge, r"\ir harden-rehearsal-fdw-acl.sql", harden)
    fingerprint = live_target(read("verify-rehearsal-schema-fingerprint.sql"))
    fingerprint = once(fingerprint, "BEGIN READ ONLY;", "")
    fingerprint = once(fingerprint, "ROLLBACK;", "")
    bridge = once(bridge, "\nBEGIN;\n", "\nBEGIN;\n" + LOCAL_GUARD + fingerprint)
    # Keep all DDL, credentials and remote read acceptance in one transaction.
    # Existing reviewed verifier is reused without its outer transaction;
    # no actual source or application writes are executed.
    verify = live_target(read("verify-rehearsal-neon-auth.sql"))
    verify = once(verify, "BEGIN READ ONLY;", "")
    verify = once(verify, "ROLLBACK;", "")
    # Run the post-commit readback in the SAME still-fenced local connection.
    # Do not reopen the database merely to open a second verification session.
    readback = live_target(read("verify-rehearsal-neon-auth.sql"))
    return PRE_FENCE + FENCE_COMMAND + once(bridge, "\nCOMMIT;\n",
        "\n" + MAPPING_SQL + payload + "\n" + MAPPING_END
        + verify + AUTH_ASSERT + LOCAL_GUARD + "\nCOMMIT;\n"
        + readback + "\nSELECT 'LIVE_AUTH_COMMITTED';\n")

def local_env():
    # Ignore every inherited libpq override, even when invoked from SSH.
    # Do not let an inherited PGOPTIONS or service redirect the connection.
    return {"PATH":"/usr/bin:/bin","LANG":"C.UTF-8","LC_ALL":"C.UTF-8","HOME":"/var/lib/postgresql"}

def psql(db, sql, host, branch, stage):
    cmd = ["/usr/bin/psql","-X","-qAt","-w","-h","/var/run/postgresql",
           "-p","5432","-U","postgres","-d",db,"-v","ON_ERROR_STOP=1",
           "-v","neon_auth_host="+host,"-v","neon_auth_branch_id="+branch]
    result = subprocess.run(cmd,input=sql,text=True,encoding="utf-8",
        stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=local_env(),timeout=90)
    if result.returncode != 0:
        # A SQL/connection error can contain sensitive data. Never relay raw
        # stdout/stderr from any Auth/mapping stage. No exception chaining.
        raise RuntimeError(stage+" failed; no secret output") from None
    return result.stdout

def main(argv):
    if len(argv)!=2:
        raise ValueError("Supply freshly verified direct Neon host and branch")
    host, branch = argv
    if not re.fullmatch(r"ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech",host) or host.split(".")[0].endswith("-pooler") or not re.fullmatch(r"br-[a-z0-9-]+",branch):
        raise ValueError("Invalid direct production endpoint metadata")
    import pwd
    if os.geteuid()!=pwd.getpwnam("postgres").pw_uid:
        raise ValueError("Run only as local postgres")
    payload = decode_source_output(psql(SOURCE,source_sql(),host,branch,"Existing Auth mapping verification"))
    print("EXISTING_AUTH_MAPPING_VERIFIED",flush=True)
    counts = psql(TARGET,live_sql(payload),host,branch,"Isolated live Auth preparation").strip().splitlines()
    if len(counts)!=7 or counts[-1]!="LIVE_AUTH_COMMITTED" or not all(x.isdecimal() for x in counts[:6]) or any(int(counts[i])<1 or int(counts[i+1])!=0 or int(counts[i+2])<1 for i in (0,3)):
        raise RuntimeError("Live Auth readback failed; no secret output")
    psql("postgres",REOPEN_SQL,host,branch,"Reopen isolated live candidate")
    print("LIVE_SCHEMA_FINGERPRINT_PASS",flush=True)
    print("FBMN_LIVE_AUTH_PASS (application CONNECT remains closed)",flush=True)

if __name__=="__main__":
    try:
        main(sys.argv[1:])
    except (ValueError,RuntimeError) as exc:
        # ValueError from decoding can contain details; expose only a fixed
        # allowlisted stage or generic error. Never print arbitrary input.
        message = str(exc)
        safe = ["Live schema fingerprint failed; no secret output",
                "Existing Auth mapping verification failed; no secret output",
                "Isolated live Auth preparation failed; no secret output",
                "Live Auth readback failed; no secret output",
                "Reopen isolated live candidate failed; no secret output"]
        print(message if message in safe else "LIVE_AUTH_PREPARE_BLOCKED",file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("LIVE_AUTH_PREPARE_BLOCKED",file=sys.stderr)
        sys.exit(1)
