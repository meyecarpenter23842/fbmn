\set ON_ERROR_STOP on
-- Read-only business data fingerprint; never read Auth rows or expose row contents.
-- Run with psql -X -qAt -F '|' on the verified source or local candidate.
-- Composite record text preserves typed values, including nondefault array bounds.
-- Object hashes include duplicate rows, and sequence last_value/is_called.
-- Sequence state is non-MVCC: a manifest is final only under a verified writer fence.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL TimeZone='UTC';
SET LOCAL DateStyle='ISO, YMD';
SET LOCAL IntervalStyle='postgres';
SET LOCAL bytea_output='hex';
SET LOCAL extra_float_digits=3;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='90s';

DO $guard$
DECLARE item record; actual_tables bigint; actual_sequences bigint; actual_views bigint;
BEGIN
 IF current_database() NOT IN ('neondb','fbmn_live','fbmn_live_cutover_candidate') THEN
  RAISE EXCEPTION 'Unexpected business manifest database';
 END IF;
 FOR item IN SELECT * FROM (VALUES
   ('fbmn_admin',8,3,0),('fbmn_catalog',9,3,0),
   ('fbmn_catalog_private',46,14,0),('fbmn_public',8,0,23),('futurebook',13,0,0)
 ) AS expected(schema_name,tables,sequences,views) LOOP
  SELECT count(*) FILTER (WHERE c.relkind='r'),
         count(*) FILTER (WHERE c.relkind='S'),
         count(*) FILTER (WHERE c.relkind='v')
    INTO actual_tables,actual_sequences,actual_views
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=item.schema_name;
  IF (actual_tables,actual_sequences,actual_views) IS DISTINCT FROM
     (item.tables::bigint,item.sequences::bigint,item.views::bigint) THEN
   RAISE EXCEPTION 'Unexpected business object inventory in %',item.schema_name;
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('fbmn_admin','fbmn_catalog','fbmn_catalog_private','fbmn_public','futurebook')
  AND (c.relkind IN ('p','m','f') OR c.relispartition OR
       EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) OR
       (c.relkind IN ('r','S') AND c.relname !~ '^[A-Za-z_][A-Za-z0-9_]*$'))) THEN
  RAISE EXCEPTION 'Unexpected business storage type or object name';
 END IF;
END
$guard$;

WITH inventory AS (
 SELECT n.nspname AS schema_name,c.relname AS object_name,c.relkind
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('fbmn_admin','fbmn_catalog','fbmn_catalog_private','fbmn_public','futurebook')
 AND c.relkind IN ('r','S')
), statements AS (
 SELECT schema_name,object_name,relkind,
 CASE WHEN relkind='r' THEN format($table$
 SELECT %L::text AS schema_name,'T'::text AS kind,%L::text AS object_name,count(*)::bigint AS row_count,
 encode(sha256(convert_to(COALESCE(string_agg(row_hash,'' ORDER BY row_hash COLLATE "C"),''),'UTF8')),'hex') AS digest
 FROM (SELECT encode(sha256(convert_to(ROW(t.*)::text,'UTF8')),'hex') AS row_hash FROM ONLY %I.%I AS t) h
 $table$,schema_name,object_name,schema_name,object_name)
 ELSE format($seq$
 SELECT %L::text AS schema_name,'S'::text AS kind,%L::text AS object_name,1::bigint AS row_count,
 encode(sha256(convert_to(jsonb_build_array(last_value,is_called)::text,'UTF8')),'hex') AS digest
 FROM %I.%I
 $seq$,schema_name,object_name,schema_name,object_name)
 END AS stmt FROM inventory
)
SELECT 'WITH objects AS ('||string_agg(stmt,' UNION ALL ' ORDER BY schema_name COLLATE "C",relkind,object_name COLLATE "C")||$report$
 ), report AS (
 SELECT 0 AS sort_key,'SCHEMA'::text AS scope,schema_name,'ALL'::text AS kind,''::text AS object_name,
 COALESCE(sum(row_count) FILTER (WHERE kind='T'),0)::bigint AS row_count,
 encode(sha256(convert_to(string_agg(jsonb_build_array(kind,object_name,row_count,digest)::text,E'\n'
 ORDER BY kind COLLATE "C",object_name COLLATE "C"),'UTF8')),'hex') AS digest
 FROM objects GROUP BY schema_name
 UNION ALL SELECT 1,'OBJECT',schema_name,kind,object_name,row_count,digest FROM objects
 )
 SELECT scope,schema_name,kind,object_name,row_count,digest FROM report
 ORDER BY sort_key,schema_name COLLATE "C",kind COLLATE "C",object_name COLLATE "C"
 $report$ AS query
FROM statements
\gexec
ROLLBACK;
