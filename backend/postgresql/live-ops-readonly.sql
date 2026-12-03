-- Live VPS only, after reviewed PR and Owner-approved migration.
-- Run as local peer postgres on fbmn_live. Does not create credentials or LOGIN.
-- No business table changes. Do not run on Neon or rehearsal.
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'fbmn_live' OR current_user <> 'postgres'
    OR session_user <> 'postgres' OR inet_client_addr() IS NOT NULL
    OR current_setting('server_version_num') <> '180007' THEN
    RAISE EXCEPTION 'Wrong database or execution identity: local live VPS postgres only';
  END IF;
END
$guard$;
CREATE ROLE fbmn_ops_live_readonly NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
ALTER ROLE fbmn_ops_live_readonly SET default_transaction_read_only = on;
ALTER ROLE fbmn_ops_live_readonly SET statement_timeout = '4s';
ALTER ROLE fbmn_ops_live_readonly SET lock_timeout = '1s';
GRANT CONNECT ON DATABASE fbmn_live TO fbmn_ops_live_readonly;
CREATE SCHEMA fbmn_ops AUTHORIZATION neondb_owner;
REVOKE ALL ON SCHEMA fbmn_ops FROM PUBLIC;
GRANT USAGE ON SCHEMA fbmn_ops TO fbmn_ops_live_readonly;

-- The fixed schema allowlist and identifier quoting prevent caller-controlled SQL.
-- This function exposes exact aggregate counts, not table content.
CREATE FUNCTION fbmn_ops.counts()
RETURNS TABLE(schema_name text,row_count bigint)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE s text; t record; total bigint; n bigint;
BEGIN
  FOREACH s IN ARRAY ARRAY['fbmn_admin','fbmn_catalog','fbmn_catalog_private','fbmn_public','futurebook']
  LOOP
    total := 0;
    FOR t IN SELECT c.relname FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace ns ON ns.oid=c.relnamespace
      WHERE ns.nspname=s AND c.relkind IN ('r','p') AND NOT c.relispartition
    LOOP
      EXECUTE format('SELECT count(*) FROM %I.%I',s,t.relname) INTO n;
      total := total+n;
    END LOOP;
    schema_name := s;
    row_count := total;
    RETURN NEXT;
  END LOOP;
END
$fn$;
ALTER FUNCTION fbmn_ops.counts() OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION fbmn_ops.counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fbmn_ops.counts() TO fbmn_ops_live_readonly;

CREATE FUNCTION fbmn_ops.session_summary()
RETURNS TABLE(allowed bigint,denied bigint,last_allowed_epoch bigint)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
  SELECT count(*) FILTER (WHERE outcome='allowed'),
         count(*) FILTER (WHERE outcome='denied'),
         extract(epoch FROM max(created_at) FILTER (WHERE outcome='allowed'))::bigint
  FROM fbmn_admin.audit_events
  WHERE action='session.read'
$fn$;
ALTER FUNCTION fbmn_ops.session_summary() OWNER TO neondb_owner;
REVOKE ALL ON FUNCTION fbmn_ops.session_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fbmn_ops.session_summary() TO fbmn_ops_live_readonly;
-- Fail closed before ever enabling LOGIN. This is a dedicated diagnostic role,
-- with only the two explicitly reviewed aggregate routines callable.
DO $verify$
DECLARE r text := 'fbmn_ops_live_readonly';
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r AND NOT rolcanlogin
     AND NOT rolinherit AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
     AND NOT rolreplication AND NOT rolbypassrls AND rolconnlimit=3)
    OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=r))
    OR has_database_privilege(r,current_database(),'CREATE')
    OR EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
       AND has_schema_privilege(r,n.oid,'CREATE')) THEN
   RAISE EXCEPTION 'Unexpected diagnostic role membership or CREATE privilege';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','v','m','f')
     AND (has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
       OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) THEN
   RAISE EXCEPTION 'Diagnostic role has direct non-system table access';
 END IF;
 IF EXISTS(WITH seq AS MATERIALIZED (
   SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema' AND c.relkind='S')
   SELECT 1 FROM seq WHERE has_sequence_privilege(r,oid,'USAGE,SELECT,UPDATE')) THEN
   RAISE EXCEPTION 'Diagnostic role has sequence privileges';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
      AND has_schema_privilege(r,n.oid,'USAGE') AND has_function_privilege(r,p.oid,'EXECUTE')
      AND p.oid NOT IN ('fbmn_ops.counts()'::regprocedure,'fbmn_ops.session_summary()'::regprocedure)) THEN
   RAISE EXCEPTION 'Diagnostic role has unexpected callable routine';
 END IF;
END
$verify$;
COMMIT;
-- Before enabling LOGIN, verify no effective grants on any business/auth table,
-- no public-schema CREATE, no executable unsafe SECURITY DEFINER functions.
-- Before LOGIN verify pg_hba permits only this role/database over the private tunnel,
-- effective CONNECT policy on other business DBs and ACLs; provision an independent
-- credential and live-only Hyperdrive through the approved protected secret path.
