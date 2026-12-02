-- Read-only verification of the existing NOLOGIN CEO role against live Neon ACL inventory.
-- Run as local postgres against fbmn_rehearsal before enabling LOGIN.
-- For a previously enabled rehearsal login, explicitly pass -v ceo_acl_expect_login=on.
-- Default remains NOLOGIN; neither mode alters ACLs, credentials or data.
\set ON_ERROR_STOP on
\if :{?ceo_acl_expect_login}
\else
\set ceo_acl_expect_login off
\endif
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';
SET LOCAL fbmn.ceo_acl_expect_login TO :'ceo_acl_expect_login';
DO $check$
DECLARE
 r text:='fbmn_ceo_push_login';
 v_role_oid oid;
 v_expect_login text:=current_setting('fbmn.ceo_acl_expect_login');
 bad int;
BEGIN
 IF current_database()<>'fbmn_rehearsal' OR current_user<>'postgres' OR
    current_setting('server_version_num')::int<>180007 THEN
   RAISE EXCEPTION 'Rehearsal PostgreSQL 18.7 postgres only';
 END IF;
 IF v_expect_login NOT IN ('off','on') THEN
   RAISE EXCEPTION 'Invalid CEO expected LOGIN mode';
 END IF;
 SELECT oid INTO v_role_oid FROM pg_roles WHERE rolname=r;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=v_role_oid AND NOT rolsuper
   AND ((NOT rolcanlogin AND v_expect_login='off') OR (rolcanlogin AND v_expect_login='on'))
   AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls)
   OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=v_role_oid)
   OR NOT has_database_privilege(r,current_database(),'CONNECT')
   OR has_database_privilege(r,current_database(),'CREATE') THEN
   RAISE EXCEPTION 'Unexpected CEO role attributes or membership';
 END IF;
 -- Checking member above only rejects privileges the CEO role can inherit.
 -- Also reject other logins that could assume/inherit the CEO role, even
 -- through intermediate NOLOGIN roles or currently dormant memberships.
 -- The trusted postgres administrator and the dedicated CEO login itself
 -- are the only exceptions; no other role (including another superuser) is trusted.
 IF EXISTS(SELECT 1 FROM pg_roles login_role
    WHERE login_role.rolcanlogin AND login_role.rolname<>'postgres'
      AND login_role.oid<>v_role_oid
      AND (pg_has_role(login_role.oid,v_role_oid,'SET')
        OR pg_has_role(login_role.oid,v_role_oid,'USAGE')
        OR pg_has_role(login_role.oid,v_role_oid,'MEMBER'))) THEN
   RAISE EXCEPTION 'Unexpected login role with CEO membership';
 END IF;
 -- Source Neon role has no persistent CREATE privilege or callable non-system routine.
 IF EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
      AND (has_schema_privilege(r,n.oid,'CREATE')
           OR (has_schema_privilege(r,n.oid,'USAGE') AND n.nspname NOT IN ('public','fbmn_admin','fbmn_catalog_private'))))
    OR NOT has_schema_privilege(r,'fbmn_admin','USAGE')
    OR NOT has_schema_privilege(r,'fbmn_catalog_private','USAGE') THEN
   RAISE EXCEPTION 'Unexpected CEO schema access';
 END IF;
 WITH expected(relation,privilege) AS (VALUES
 ('fbmn_admin.principal_permissions','SELECT'),
 ('fbmn_catalog_private.ceo_ads_approvals','SELECT'),
 ('fbmn_catalog_private.ceo_ads_approvals','INSERT'),
 ('fbmn_catalog_private.ceo_ads_approvals','UPDATE'),
 ('fbmn_catalog_private.ceo_ads_audit','SELECT'),
 ('fbmn_catalog_private.ceo_ads_audit','INSERT'),
 ('fbmn_catalog_private.ceo_ads_connections','SELECT'),
 ('fbmn_catalog_private.ceo_ads_connections','INSERT'),
 ('fbmn_catalog_private.ceo_ads_connections','UPDATE'),
 ('fbmn_catalog_private.ceo_ads_connections','DELETE'),
 ('fbmn_catalog_private.ceo_ads_drafts','SELECT'),
 ('fbmn_catalog_private.ceo_ads_drafts','INSERT'),
 ('fbmn_catalog_private.ceo_ads_drafts','UPDATE'),
 ('fbmn_catalog_private.ceo_ads_drafts','DELETE'),
 ('fbmn_catalog_private.ceo_gsc_oauth_grants','SELECT'),
 ('fbmn_catalog_private.ceo_gsc_oauth_grants','INSERT'),
 ('fbmn_catalog_private.ceo_gsc_oauth_grants','UPDATE'),
 ('fbmn_catalog_private.ceo_gsc_oauth_grants','DELETE'),
 ('fbmn_catalog_private.ceo_inbox_reads','SELECT'),
 ('fbmn_catalog_private.ceo_inbox_reads','INSERT'),
 ('fbmn_catalog_private.ceo_inbox_reads','UPDATE'),
 ('fbmn_catalog_private.ceo_inbox_reads','DELETE'),
 ('fbmn_catalog_private.ceo_mail_catalog','SELECT'),
 ('fbmn_catalog_private.ceo_mail_catalog','INSERT'),
 ('fbmn_catalog_private.ceo_mail_catalog','UPDATE'),
 ('fbmn_catalog_private.ceo_mail_scan','SELECT'),
 ('fbmn_catalog_private.ceo_mail_scan','UPDATE'),
 ('fbmn_catalog_private.ceo_push_delivery_receipts','SELECT'),
 ('fbmn_catalog_private.ceo_push_delivery_receipts','INSERT'),
 ('fbmn_catalog_private.ceo_push_delivery_receipts','DELETE'),
 ('fbmn_catalog_private.ceo_push_events','SELECT'),
 ('fbmn_catalog_private.ceo_push_events','INSERT'),
 ('fbmn_catalog_private.ceo_push_events','UPDATE'),
 ('fbmn_catalog_private.ceo_push_events','DELETE'),
 ('fbmn_catalog_private.ceo_push_subscriptions','SELECT'),
 ('fbmn_catalog_private.ceo_push_subscriptions','INSERT'),
 ('fbmn_catalog_private.ceo_push_subscriptions','UPDATE'),
 ('fbmn_catalog_private.ceo_push_subscriptions','DELETE'),
 ('fbmn_catalog_private.ceo_request_reads','SELECT'),
 ('fbmn_catalog_private.ceo_request_reads','INSERT'),
 ('fbmn_catalog_private.ceo_request_reads','DELETE')
 ), actual AS (
   SELECT n.nspname||'.'||c.relname AS relation, v.privilege
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) v(privilege)
   WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
     AND c.relkind IN ('r','p','v','m','f')
     AND has_table_privilege(r,c.oid,v.privilege)
 ), differences AS (
  (SELECT * FROM expected EXCEPT SELECT * FROM actual)
  UNION ALL (SELECT * FROM actual EXCEPT SELECT * FROM expected)
 )
 SELECT count(*) INTO bad FROM differences;
 IF bad<>0 THEN RAISE EXCEPTION 'CEO table-level privileges differ from source'; END IF;
 WITH expected_columns(relation,col) AS (VALUES
 ('fbmn_admin.principals','auth_subject'),
 ('fbmn_admin.principals','role'),
 ('fbmn_admin.principals','enabled'),
 ('fbmn_catalog_private.chat_conversations','session_id'),
 ('fbmn_catalog_private.chat_conversations','created_at'),
 ('fbmn_catalog_private.chat_conversations','updated_at'),
 ('fbmn_catalog_private.chat_turns','id'),
 ('fbmn_catalog_private.chat_turns','session_id'),
 ('fbmn_catalog_private.chat_turns','created_at'),
 ('fbmn_catalog_private.contact_requests','id'),
 ('fbmn_catalog_private.contact_requests','status'),
 ('fbmn_catalog_private.contact_requests','created_at'),
 ('fbmn_catalog_private.outsourcing_requests','id'),
 ('fbmn_catalog_private.outsourcing_requests','status'),
 ('fbmn_catalog_private.outsourcing_requests','created_at')
 ), actual_columns AS (
  SELECT n.nspname||'.'||c.relname AS relation,a.attname::text AS col
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
    AND c.relkind IN ('r','p','v','m','f')
    AND NOT has_table_privilege(r,c.oid,'SELECT')
    AND has_column_privilege(r,c.oid,a.attnum,'SELECT')
 ), differences AS (
   (SELECT * FROM expected_columns EXCEPT SELECT * FROM actual_columns)
   UNION ALL (SELECT * FROM actual_columns EXCEPT SELECT * FROM expected_columns)
 )
 SELECT count(*) INTO bad FROM differences;
 IF bad<>0 THEN RAISE EXCEPTION 'CEO column-level SELECT privileges differ from source'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','v','m','f')
   AND ((NOT has_table_privilege(r,c.oid,'INSERT') AND has_any_column_privilege(r,c.oid,'INSERT'))
     OR (NOT has_table_privilege(r,c.oid,'UPDATE') AND has_any_column_privilege(r,c.oid,'UPDATE'))
     OR has_any_column_privilege(r,c.oid,'REFERENCES'))) THEN
   RAISE EXCEPTION 'Unexpected CEO column-level mutation privilege';
 END IF;
 WITH seq AS MATERIALIZED (
  SELECT c.oid,n.nspname||'.'||c.relname AS relation
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind='S' AND n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
 )
 SELECT count(*) INTO bad FROM seq
 WHERE CASE WHEN relation='fbmn_catalog_private.ceo_ads_audit_id_seq'
   THEN NOT has_sequence_privilege(r,oid,'USAGE') OR NOT has_sequence_privilege(r,oid,'SELECT') OR has_sequence_privilege(r,oid,'UPDATE')
   ELSE has_sequence_privilege(r,oid,'USAGE,SELECT,UPDATE') END;
 IF bad<>0 OR to_regclass('fbmn_catalog_private.ceo_ads_audit_id_seq') IS NULL THEN
   RAISE EXCEPTION 'CEO sequence privileges differ from source';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
   AND has_schema_privilege(r,n.oid,'USAGE') AND has_function_privilege(r,p.oid,'EXECUTE')) THEN
   RAISE EXCEPTION 'Unexpected callable CEO routine';
 END IF;
 IF v_expect_login='off' THEN
   RAISE NOTICE 'CEO NOLOGIN role ACL matches reviewed source inventory';
 ELSE
   RAISE NOTICE 'CEO LOGIN role ACL matches reviewed source inventory';
 END IF;
END
$check$;
ROLLBACK;
