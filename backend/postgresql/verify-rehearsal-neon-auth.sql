-- Rehearsal verification AFTER provisioning the dedicated reader mapping.
-- Prints counts/booleans only, not names, emails, subjects, or credentials.
BEGIN READ ONLY;
SET LOCAL statement_timeout='12s';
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
DECLARE
  v_server_oid oid;
  v_table_oid oid;
  v_owner_oid oid;
  v_mapping_oid oid;
BEGIN
  IF current_database() <> 'fbmn_rehearsal' OR current_user <> 'postgres'
     OR current_setting('server_version_num')::int<>180007 THEN
    RAISE EXCEPTION 'Wrong rehearsal database, postgres role, or PostgreSQL version';
  END IF;
  SELECT oid INTO v_owner_oid FROM pg_roles
    WHERE rolname='neondb_owner' AND NOT rolcanlogin;
  IF v_owner_oid IS NULL THEN
    RAISE EXCEPTION 'Expected local NOLOGIN Auth bridge owner';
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
      AND (pg_has_role(r.oid,v_owner_oid,'SET')
        OR pg_has_role(r.oid,v_owner_oid,'USAGE')
        OR pg_has_role(r.oid,v_owner_oid,'MEMBER'))) THEN
    RAISE EXCEPTION 'Unexpected login role with Auth FDW owner membership';
  END IF;
  -- PUBLIC execution on local extension helpers is not part of the source CEO
  -- ACL. Reject all explicit non-owner routine ACLs before making remote reads.
  IF EXISTS(SELECT 1 FROM pg_extension e
      JOIN pg_depend d ON d.refclassid='pg_extension'::regclass AND d.refobjid=e.oid
        AND d.classid='pg_proc'::regclass AND d.deptype='e'
      JOIN pg_proc p ON p.oid=d.objid
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE e.extname='postgres_fdw' AND (p.proowner<>(SELECT oid FROM pg_roles WHERE rolname='postgres')
        OR a.grantee<>p.proowner)) THEN
    RAISE EXCEPTION 'Unexpected postgres_fdw routine grants';
  END IF;
  SELECT s.oid INTO v_server_oid
    FROM pg_foreign_server s JOIN pg_foreign_data_wrapper w ON w.oid=s.srvfdw
    WHERE s.srvname='fbmn_neon_auth' AND w.fdwname='postgres_fdw'
      AND s.srvowner=(SELECT oid FROM pg_roles WHERE rolname='postgres')
      AND obj_description(s.oid,'pg_foreign_server')=current_setting('fbmn.verified_auth_branch');
  IF v_server_oid IS NULL THEN
    RAISE EXCEPTION 'Unexpected Auth FDW identity, owner or verified branch';
  END IF;
  -- Compare the COMPLETE option set, including absence of alternate hostaddr,
  -- service, TLS overrides, or new options; never emit catalog option values.
  IF ARRAY(SELECT o.option_name||'='||o.option_value
      FROM pg_foreign_server s CROSS JOIN LATERAL pg_options_to_table(s.srvoptions) o
      WHERE s.oid=v_server_oid ORDER BY o.option_name COLLATE "C")
      IS DISTINCT FROM ARRAY[
        'connect_timeout=3','dbname=neondb',
        'host='||current_setting('fbmn.verified_auth_host'),'port=5432',
        'sslmode=verify-full','sslrootcert=/etc/ssl/certs/ca-certificates.crt',
        'truncatable=false','updatable=false'
      ] THEN
    RAISE EXCEPTION 'Unexpected Auth FDW server options';
  END IF;
  SELECT c.oid INTO v_table_oid
    FROM pg_foreign_table f JOIN pg_class c ON c.oid=f.ftrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE f.ftserver=v_server_oid AND n.nspname='neon_auth' AND c.relname='user'
      AND c.relkind='f' AND c.relowner=v_owner_oid AND n.nspowner=v_owner_oid;
  IF v_table_oid IS NULL OR ARRAY(SELECT o.option_name||'='||o.option_value
      FROM pg_foreign_table f CROSS JOIN LATERAL pg_options_to_table(f.ftoptions) o
      WHERE f.ftrelid=v_table_oid ORDER BY o.option_name COLLATE "C")
      IS DISTINCT FROM ARRAY['schema_name=neon_auth','table_name=user'] THEN
    RAISE EXCEPTION 'Unexpected Auth FDW foreign table options or owner';
  END IF;
  IF ARRAY(SELECT a.attname::text||':'||format_type(a.atttypid,a.atttypmod)
      ||':'||a.attnotnull::text||':'||
        CASE WHEN a.attcollation=0 THEN 'none'
             WHEN a.attcollation='pg_catalog."default"'::regcollation
                  AND cl.collprovider='d' AND cl.collisdeterministic THEN 'pg_catalog.default'
             ELSE 'unexpected' END
      FROM pg_attribute a LEFT JOIN pg_collation cl ON cl.oid=a.attcollation
      WHERE a.attrelid=v_table_oid AND a.attnum>0 AND NOT a.attisdropped
      ORDER BY a.attnum)
      IS DISTINCT FROM ARRAY['id:uuid:true:none','name:text:true:pg_catalog.default',
        'email:text:true:pg_catalog.default','emailVerified:boolean:true:none']
    OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=v_table_oid
      AND a.attnum>0 AND NOT a.attisdropped AND coalesce(cardinality(a.attfdwoptions),0)<>0) THEN
    RAISE EXCEPTION 'Unexpected Auth FDW column definition or options';
  END IF;
  SELECT m.oid INTO v_mapping_oid FROM pg_user_mapping m
    WHERE m.umserver=v_server_oid AND m.umuser=v_owner_oid;
  IF v_mapping_oid IS NULL OR (SELECT count(*) FROM pg_user_mapping m
      WHERE m.umserver=v_server_oid)<>1 THEN
    RAISE EXCEPTION 'Expected exactly one non-PUBLIC owner mapping';
  END IF;
  -- Mapping credentials are intentionally never selected into output or errors.
  IF ARRAY(SELECT o.option_name FROM pg_user_mapping m
      CROSS JOIN LATERAL pg_options_to_table(m.umoptions) o
      WHERE m.oid=v_mapping_oid ORDER BY o.option_name COLLATE "C")
      IS DISTINCT FROM ARRAY['password','user']
    OR NOT EXISTS (SELECT 1 FROM pg_user_mapping m
      CROSS JOIN LATERAL pg_options_to_table(m.umoptions) o
      WHERE m.oid=v_mapping_oid AND o.option_name='user'
        AND o.option_value='fbmn_vps_auth_reader')
    OR NOT EXISTS (SELECT 1 FROM pg_user_mapping m
      CROSS JOIN LATERAL pg_options_to_table(m.umoptions) o
      WHERE m.oid=v_mapping_oid AND o.option_name='password'
        AND length(o.option_value)>0) THEN
    RAISE EXCEPTION 'Unexpected Auth FDW mapping options or reader identity';
  END IF;
  RAISE NOTICE 'Auth FDW local security configuration PASS';
END
$guard$;
SET LOCAL ROLE neondb_owner;
SELECT count(*) AS live_auth_identities FROM neon_auth."user";
SELECT count(*) AS missing_auth_subjects
FROM fbmn_admin.principals p
WHERE NOT EXISTS (SELECT 1 FROM neon_auth."user" u WHERE u.id::text=p.auth_subject);
SELECT count(*) AS owner_staff_list_size
FROM (
  SELECT jsonb_array_elements(fbmn_admin.user01_list_staff(p.auth_subject))
  FROM fbmn_admin.principals p WHERE p.enabled AND p.role::text='owner'
) t;
RESET ROLE;
ROLLBACK;
