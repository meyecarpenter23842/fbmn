-- Read-only target preflight, locally as postgres. No customer rows, no credentials.
-- Expected structural inventory from live Neon source on 2026-12-01, after original restore.
-- psql -X -v ON_ERROR_STOP=1 -d fbmn_rehearsal -f verify-rehearsal-inventory.sql
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';
DO $guard$
BEGIN
  IF current_database()<>'fbmn_rehearsal' OR current_user<>'postgres'
      OR current_setting('server_version_num')::int<180007 THEN
    RAISE EXCEPTION 'Wrong target, role or PostgreSQL version';
  END IF;
END
$guard$;
WITH expected(schema_name,tables,views,sequences,validated_fks,unvalidated_fks,functions) AS (
 VALUES ('fbmn_admin',8,0,3,5,0,2),
        ('fbmn_catalog',9,0,3,8,0,1),
        ('fbmn_catalog_private',46,0,14,17,0,0),
        ('fbmn_public',8,23,0,3,0,2),
        ('futurebook',13,0,0,15,0,3)
), actual AS (
 SELECT n.nspname::text AS schema_name,
  count(*) FILTER (WHERE c.relkind IN ('r','p'))::int AS tables,
  count(*) FILTER (WHERE c.relkind='v')::int AS views,
  count(*) FILTER (WHERE c.relkind='S')::int AS sequences,
  (SELECT count(*) FROM pg_constraint k WHERE k.connamespace=n.oid AND k.contype='f' AND k.convalidated)::int AS validated_fks,
  (SELECT count(*) FROM pg_constraint k WHERE k.connamespace=n.oid AND k.contype='f' AND NOT k.convalidated)::int AS unvalidated_fks,
  (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n.oid)::int AS functions
 FROM pg_namespace n LEFT JOIN pg_class c ON c.relnamespace=n.oid
 WHERE n.nspname IN (SELECT schema_name FROM expected)
 GROUP BY n.oid,n.nspname
)
SELECT e.schema_name,a.tables,a.views,a.sequences,a.validated_fks,a.unvalidated_fks,a.functions,
       (a.tables,a.views,a.sequences,a.validated_fks,a.unvalidated_fks,a.functions)
       IS NOT DISTINCT FROM
       (e.tables,e.views,e.sequences,e.validated_fks,e.unvalidated_fks,e.functions) AS matches_source
FROM expected e LEFT JOIN actual a USING(schema_name) ORDER BY 1;
DO $check$
DECLARE bad int;
BEGIN
 WITH expected(schema_name,tables,views,sequences,validated_fks,unvalidated_fks,functions) AS (
  VALUES ('fbmn_admin',8,0,3,5,0,2),
         ('fbmn_catalog',9,0,3,8,0,1),
         ('fbmn_catalog_private',46,0,14,17,0,0),
         ('fbmn_public',8,23,0,3,0,2),
         ('futurebook',13,0,0,15,0,3)
 ), actual AS (
  SELECT n.nspname::text AS schema_name,
   count(*) FILTER (WHERE c.relkind IN ('r','p'))::int AS tables,
   count(*) FILTER (WHERE c.relkind='v')::int AS views,
   count(*) FILTER (WHERE c.relkind='S')::int AS sequences,
   (SELECT count(*) FROM pg_constraint k WHERE k.connamespace=n.oid AND k.contype='f' AND k.convalidated)::int AS validated_fks,
   (SELECT count(*) FROM pg_constraint k WHERE k.connamespace=n.oid AND k.contype='f' AND NOT k.convalidated)::int AS unvalidated_fks,
   (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n.oid)::int AS functions
  FROM pg_namespace n LEFT JOIN pg_class c ON c.relnamespace=n.oid
  WHERE n.nspname IN (SELECT schema_name FROM expected)
  GROUP BY n.oid,n.nspname
 )
 SELECT count(*) INTO bad FROM expected e LEFT JOIN actual a USING(schema_name)
 WHERE (a.tables,a.views,a.sequences,a.validated_fks,a.unvalidated_fks,a.functions)
       IS DISTINCT FROM
       (e.tables,e.views,e.sequences,e.validated_fks,e.unvalidated_fks,e.functions);
 IF bad<>0 THEN RAISE EXCEPTION 'Business schema inventory differs from source'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='neon_auth' AND c.relkind IN ('r','p','m')) THEN
   RAISE EXCEPTION 'Unexpected local Neon Auth storage';
 END IF;
END
$check$;
ROLLBACK;
