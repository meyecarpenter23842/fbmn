-- Rehearsal only: fix default PUBLIC execution on the five local postgres_fdw
-- extension functions. One atomic DO statement, also included by Auth bootstrap.
-- No foreign connection, credential, business data, or function body changes.
\set ON_ERROR_STOP on
DO $fdw_acl$
DECLARE
  v_owner oid;
  v_extension oid;
  v_expected oid[];
  v_actual oid[];
BEGIN
  IF current_database()<>'fbmn_rehearsal' OR session_user<>'postgres'
     OR current_user<>'postgres' OR inet_client_addr() IS NOT NULL
     OR current_setting('server_version_num')::int<>180007 THEN
    RAISE EXCEPTION 'FDW ACL hardening requires local postgres socket, rehearsal DB and PG 18.7';
  END IF;
  SELECT oid INTO v_owner FROM pg_roles WHERE rolname='postgres';
  SELECT e.oid INTO v_extension FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
    WHERE e.extname='postgres_fdw' AND e.extowner=v_owner AND n.nspname='public';
  v_expected:=ARRAY[
    to_regprocedure('public.postgres_fdw_handler()')::oid,
    to_regprocedure('public.postgres_fdw_validator(text[],oid)')::oid,
    to_regprocedure('public.postgres_fdw_disconnect(text)')::oid,
    to_regprocedure('public.postgres_fdw_disconnect_all()')::oid,
    to_regprocedure('public.postgres_fdw_get_connections(boolean)')::oid
  ];
  SELECT array_agg(p.oid ORDER BY p.oid) INTO v_actual
    FROM pg_depend d JOIN pg_proc p ON p.oid=d.objid
    WHERE d.classid='pg_proc'::regclass AND d.refclassid='pg_extension'::regclass
      AND d.refobjid=v_extension AND d.deptype='e' AND d.objsubid=0 AND d.refobjsubid=0;
  IF v_extension IS NULL OR array_position(v_expected,NULL::oid) IS NOT NULL
     OR v_actual IS DISTINCT FROM ARRAY(SELECT unnest(v_expected) ORDER BY 1)
     OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=ANY(v_expected) AND p.proowner<>v_owner) THEN
    RAISE EXCEPTION 'Unexpected postgres_fdw extension routine inventory or owner';
  END IF;
  -- Refuse explicit non-owner grants instead of silently revoking unrelated ACLs.
  IF EXISTS(SELECT 1 FROM pg_proc p
     CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
     WHERE p.oid=ANY(v_expected) AND a.grantee NOT IN (0,v_owner)) THEN
    RAISE EXCEPTION 'Unexpected explicit postgres_fdw routine grants';
  END IF;
  REVOKE EXECUTE ON FUNCTION public.postgres_fdw_handler(),
    public.postgres_fdw_validator(text[],oid), public.postgres_fdw_disconnect(text),
    public.postgres_fdw_disconnect_all(), public.postgres_fdw_get_connections(boolean) FROM PUBLIC;
  IF EXISTS(SELECT 1 FROM pg_proc p
     CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
     WHERE p.oid=ANY(v_expected) AND a.grantee<>v_owner) THEN
    RAISE EXCEPTION 'Unexpected remaining postgres_fdw routine grants';
  END IF;
  RAISE NOTICE 'Rehearsal postgres_fdw routine ACL hardened (5 exact functions)';
END
$fdw_acl$;
