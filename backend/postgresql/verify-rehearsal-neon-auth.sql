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
BEGIN
  IF current_database() <> 'fbmn_rehearsal' OR current_user <> 'postgres'
     OR current_setting('server_version_num')::int<>180007
     OR NOT EXISTS (SELECT 1 FROM pg_foreign_server s
       CROSS JOIN LATERAL pg_options_to_table(s.srvoptions) o
       WHERE s.srvname='fbmn_neon_auth' AND o.option_name='host'
         AND o.option_value=current_setting('fbmn.verified_auth_host')
         AND obj_description(s.oid,'pg_foreign_server')=current_setting('fbmn.verified_auth_branch'))
     OR NOT EXISTS (SELECT 1 FROM pg_foreign_table f JOIN pg_class c ON c.oid=f.ftrelid
       JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_foreign_server s ON s.oid=f.ftserver
       WHERE n.nspname='neon_auth' AND c.relname='user' AND s.srvname='fbmn_neon_auth') THEN
    RAISE EXCEPTION 'Wrong target, Auth bridge not installed, or live production endpoint changed';
  END IF;
  IF (SELECT count(*) FROM pg_user_mapping m JOIN pg_foreign_server s ON s.oid=m.umserver
      JOIN pg_roles r ON r.oid=m.umuser WHERE s.srvname='fbmn_neon_auth' AND r.rolname='neondb_owner')<>1
    OR (SELECT count(*) FROM pg_user_mapping m JOIN pg_foreign_server s ON s.oid=m.umserver
      WHERE s.srvname='fbmn_neon_auth')<>1 THEN
    RAISE EXCEPTION 'Expected exactly one non-PUBLIC owner mapping';
  END IF;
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
