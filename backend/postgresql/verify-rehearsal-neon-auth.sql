-- Rehearsal verification AFTER provisioning the dedicated reader mapping.
-- Prints counts/booleans only, not names, emails, subjects, or credentials.
BEGIN READ ONLY;
SET LOCAL statement_timeout='12s';
DO $guard$
BEGIN
  IF current_database() <> 'fbmn_rehearsal' OR current_user <> 'postgres'
     OR NOT EXISTS (SELECT 1 FROM pg_foreign_table f JOIN pg_class c ON c.oid=f.ftrelid
       JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_foreign_server s ON s.oid=f.ftserver
       WHERE n.nspname='neon_auth' AND c.relname='user' AND s.srvname='fbmn_neon_auth') THEN
    RAISE EXCEPTION 'Wrong target or Auth bridge not installed';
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
