-- VPS rehearsal ONLY; execute as local postgres AFTER source reader approval.
-- Requires PostgreSQL 18 postgres_fdw and trusted system CA roots.
-- Does not create/login any Auth users, copy Auth data or alter business functions.
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'fbmn_rehearsal' OR current_user <> 'postgres'
     OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='neon_auth')
     OR EXISTS (SELECT 1 FROM pg_foreign_server WHERE srvname='fbmn_neon_auth')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='neondb_owner' AND NOT rolcanlogin)
     OR to_regprocedure('fbmn_admin.user01_list_staff(text)') IS NULL
     OR to_regprocedure('fbmn_admin.user01_save_staff(text,text,text,boolean,text[],text[],integer)') IS NULL
     OR to_regprocedure('futurebook.activate_staging_customer_request(uuid,text)') IS NULL
     OR to_regprocedure('futurebook.approve_staging_customer_request(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'Wrong target database, missing restore or existing Auth bridge';
  END IF;
END
$guard$;
CREATE EXTENSION IF NOT EXISTS postgres_fdw;
CREATE SCHEMA neon_auth AUTHORIZATION neondb_owner;
REVOKE ALL ON SCHEMA neon_auth FROM PUBLIC;
CREATE SERVER fbmn_neon_auth FOREIGN DATA WRAPPER postgres_fdw OPTIONS (
  host 'ep-old-moon-b5lq2yse.c-7.us-east-2.aws.neon.tech',
  port '5432', dbname 'neondb', sslmode 'verify-full',
  sslrootcert '/etc/ssl/certs/ca-certificates.crt',
  connect_timeout '3', updatable 'false', truncatable 'false'
);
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
