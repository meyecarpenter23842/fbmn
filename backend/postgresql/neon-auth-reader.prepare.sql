-- SOURCE NEON production ONLY, after separate approval and branch verification.
-- This file creates a NOLOGIN reader for live Auth identity metadata, not an Auth migration.
-- Never run this on the VPS. No password or login is provisioned by this script.
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'neondb'
     OR current_user <> 'neondb_owner'
     OR to_regclass('neon_auth."user"') IS NULL
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fbmn_vps_auth_reader') THEN
    RAISE EXCEPTION 'Wrong source database/role or reader already exists';
  END IF;
END
$guard$;
CREATE ROLE fbmn_vps_auth_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE fbmn_vps_auth_reader SET default_transaction_read_only = on;
ALTER ROLE fbmn_vps_auth_reader SET statement_timeout = '4s';
ALTER ROLE fbmn_vps_auth_reader SET lock_timeout = '1s';
GRANT CONNECT ON DATABASE neondb TO fbmn_vps_auth_reader;
GRANT USAGE ON SCHEMA neon_auth TO fbmn_vps_auth_reader;
GRANT SELECT (id, name, email, "emailVerified") ON neon_auth."user" TO fbmn_vps_auth_reader;

-- Fail the whole transaction if any inherited or PUBLIC privilege breaks isolation.
DO $verify$
DECLARE reader text := 'fbmn_vps_auth_reader'; identity_oid oid := 'neon_auth."user"'::regclass;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=reader)
    OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname=reader AND
      (rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Unexpected reader attributes or role membership';
  END IF;
  IF has_table_privilege(reader, identity_oid, 'SELECT')
    OR NOT has_column_privilege(reader, identity_oid, 'id', 'SELECT')
    OR NOT has_column_privilege(reader, identity_oid, 'name', 'SELECT')
    OR NOT has_column_privilege(reader, identity_oid, 'email', 'SELECT')
    OR NOT has_column_privilege(reader, identity_oid, 'emailVerified', 'SELECT')
    OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=identity_oid
       AND a.attnum>0 AND NOT a.attisdropped
       AND a.attname NOT IN ('id','name','email','emailVerified')
       AND has_column_privilege(reader,identity_oid,a.attnum,'SELECT')) THEN
    RAISE EXCEPTION 'Unexpected Auth column access';
  END IF;
  -- All non-system namespaces, including public, extension schemas and future schemas.
  -- PostgreSQL reserves pg_* names for system schemas; do not exclude public.
  IF has_database_privilege(reader,current_database(),'CREATE')
    OR EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND has_schema_privilege(reader,n.oid,'CREATE')) THEN
    RAISE EXCEPTION 'Unexpected persistent object creation privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
        AND c.relkind IN ('r','p','v','m','f') AND
        ((c.oid<>identity_oid AND
          (has_table_privilege(reader,c.oid,'SELECT') OR has_any_column_privilege(reader,c.oid,'SELECT')))
         OR has_table_privilege(reader,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
         OR has_any_column_privilege(reader,c.oid,'INSERT,UPDATE,REFERENCES'))) THEN
    RAISE EXCEPTION 'Unexpected non-system relation privileges';
  END IF;
  -- The planner may evaluate has_sequence_privilege before a relkind predicate.
  -- Materialize only sequence OIDs first: non-sequence relations raise SQLSTATE 42809.
  IF EXISTS (WITH seq AS MATERIALIZED (
      SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind='S')
      SELECT 1 FROM seq WHERE has_sequence_privilege(reader,oid,'SELECT,USAGE,UPDATE')) THEN
    RAISE EXCEPTION 'Unexpected non-system sequence privileges';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
        AND has_schema_privilege(reader,n.oid,'USAGE') AND has_function_privilege(reader,p.oid,'EXECUTE')) THEN
    RAISE EXCEPTION 'Unexpected callable non-system routines';
  END IF;
END
$verify$;
COMMIT;
-- Separate approved step: set a strong dedicated password via \password
-- then ALTER ROLE fbmn_vps_auth_reader LOGIN; verify effective privileges as that role.
-- No credentials, sessions, account, verification, or Auth writes are granted.
