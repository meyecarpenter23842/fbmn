-- VPS rehearsal ONLY; execute as local postgres AFTER source reader approval.
-- Requires PostgreSQL 18.7 postgres_fdw and trusted system CA roots.
-- Use psql -X -v ON_ERROR_STOP=1 -v neon_auth_host=... -v neon_auth_branch_id=...
-- Resolve immediately before executing; never reuse historical evidence.
-- Does not create/login any Auth users, copy Auth data or alter business functions.
BEGIN;
-- Pass the fresh direct hostname and branch ID from a verified live Neon API
-- lookup (resolve-neon-auth-production.mjs or equivalent trusted connector).
-- psql safely quotes both values as SQL literals. Missing values fail closed.
SET LOCAL fbmn.verified_auth_host TO :'neon_auth_host';
SET LOCAL fbmn.verified_auth_branch TO :'neon_auth_branch_id';
DO $endpoint_guard$
BEGIN
 IF current_setting('fbmn.verified_auth_host',true) !~ '^ep-[a-z0-9-]+[.][a-z0-9.-]+[.]neon[.]tech$'
    OR split_part(current_setting('fbmn.verified_auth_host',true),'.',1) LIKE '%-pooler'
    OR current_setting('fbmn.verified_auth_branch',true) !~ '^br-[a-z0-9-]+$' THEN
   RAISE EXCEPTION 'Missing or invalid verified direct Neon production endpoint';
 END IF;
END
$endpoint_guard$;
DO $guard$
BEGIN
  IF current_database() <> 'fbmn_rehearsal' OR current_user <> 'postgres'
     OR current_setting('server_version_num')::int<>180007
     OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='neon_auth')
     OR EXISTS (SELECT 1 FROM pg_foreign_server WHERE srvname='fbmn_neon_auth')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='neondb_owner' AND NOT rolcanlogin)
     OR to_regprocedure('fbmn_admin.user01_list_staff(text)') IS NULL
     OR to_regprocedure('fbmn_admin.user01_save_staff(text,text,text,boolean,text[],text[],integer)') IS NULL
     OR to_regprocedure('futurebook.activate_staging_customer_request(uuid,text)') IS NULL
     OR to_regprocedure('futurebook.approve_staging_customer_request(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'Wrong target database, missing restore or existing Auth bridge';
  END IF;
  -- Source Neon 18.7 uses the built-in C.UTF-8 database default, version 1.
  -- The catalog default collation name alone is not proof of equal semantics.
  IF NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datname=current_database()
      AND d.datlocprovider='b' AND d.datlocale='C.UTF-8'
      AND d.datcollate='C.UTF-8' AND d.datctype='C.UTF-8'
      AND d.datcollversion='1' AND pg_database_collation_actual_version(d.oid)='1') THEN
    RAISE EXCEPTION 'Auth FDW database default collation differs from reviewed Neon source';
  END IF;
  -- Only the trusted local postgres administrator may assume the mapping owner.
  -- NOLOGIN does not prevent a login from inheriting or SET ROLE via membership.
  -- MEMBER also rejects dormant membership paths (including grantable roles).
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolcanlogin AND r.rolname<>'postgres'
      AND (pg_has_role(r.oid,(SELECT oid FROM pg_roles WHERE rolname='neondb_owner'),'SET')
        OR pg_has_role(r.oid,(SELECT oid FROM pg_roles WHERE rolname='neondb_owner'),'USAGE')
        OR pg_has_role(r.oid,(SELECT oid FROM pg_roles WHERE rolname='neondb_owner'),'MEMBER'))) THEN
    RAISE EXCEPTION 'Unexpected login role with Auth FDW owner membership';
  END IF;
END
$guard$;
CREATE EXTENSION IF NOT EXISTS postgres_fdw WITH SCHEMA public;
-- Extension helper functions are installed with default PUBLIC EXECUTE.
-- Reuse the atomic, exact extension-member hardening step on every restore.
\ir harden-rehearsal-fdw-acl.sql
CREATE SCHEMA neon_auth AUTHORIZATION neondb_owner;
REVOKE ALL ON SCHEMA neon_auth FROM PUBLIC;
CREATE SERVER fbmn_neon_auth FOREIGN DATA WRAPPER postgres_fdw OPTIONS (
  host :'neon_auth_host',
  port '5432', dbname 'neondb', sslmode 'verify-full',
  sslrootcert '/etc/ssl/certs/ca-certificates.crt',
  connect_timeout '3', updatable 'false', truncatable 'false'
);
COMMENT ON SERVER fbmn_neon_auth IS :'neon_auth_branch_id';
REVOKE ALL ON FOREIGN SERVER fbmn_neon_auth FROM PUBLIC;
GRANT USAGE ON FOREIGN SERVER fbmn_neon_auth TO neondb_owner;
CREATE FOREIGN TABLE neon_auth."user" (
  id uuid NOT NULL, name text NOT NULL, email text NOT NULL,
  "emailVerified" boolean NOT NULL
) SERVER fbmn_neon_auth OPTIONS (schema_name 'neon_auth', table_name 'user');
ALTER FOREIGN TABLE neon_auth."user" OWNER TO neondb_owner;
REVOKE ALL ON TABLE neon_auth."user" FROM PUBLIC;
DO $verify$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['fbmn_admin_http_staging','fbmn_admin_runtime','fbmn_ceo_push_login','fbmn_p5_public_login','fbmn_ops_readonly']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      IF has_schema_privilege(r,'neon_auth','USAGE') OR
         has_any_column_privilege(r,'neon_auth."user"','SELECT') OR
         has_server_privilege(r,'fbmn_neon_auth','USAGE') THEN
        RAISE EXCEPTION 'Application role must not directly access Auth bridge';
      END IF;
    END IF;
  END LOOP;
END
$verify$;
COMMIT;
-- NO USER MAPPING YET. Local postgres must separately provision the dedicated
-- Neon reader password as a mapping for neondb_owner only; never map PUBLIC.
-- Do not disable password_required, TLS verification or the read-only options.
