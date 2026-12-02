-- VPS rehearsal only. Run from a fresh, local psql -X -f process, not an
-- interactive production session or a --single-transaction wrapper.
-- Supply neon_auth_host and neon_auth_branch_id from a fresh live metadata lookup.
-- Never echo identities, email, secrets or SQL driver details.
\set ON_ERROR_STOP on
\set ECHO none
\set VERBOSITY terse
\set SHOW_CONTEXT never

DO $local_guard$
BEGIN
 IF current_database()<>'fbmn_rehearsal' OR current_user<>'postgres'
    OR session_user<>'postgres' OR inet_client_addr() IS NOT NULL
    OR current_setting('server_version_num')::int<>180007 THEN
   RAISE EXCEPTION 'Mutation verifier requires local postgres socket, rehearsal DB and PG 18.7';
 END IF;
END
$local_guard$;

-- Each existing verifier has its own read-only transaction and rollback.
-- Fingerprint and exact FDW options/mapping must pass before any mutation.
\ir verify-rehearsal-schema-fingerprint.sql
\ir verify-rehearsal-neon-auth.sql

BEGIN;
SET LOCAL statement_timeout='25s';
SET LOCAL lock_timeout='1000ms';
SET LOCAL idle_in_transaction_session_timeout='30s';
SET LOCAL TIME ZONE 'UTC';
-- Serialize local changes to tested rows during the rollback transaction.
LOCK TABLE fbmn_admin.principals,fbmn_admin.principal_channels,
 fbmn_admin.principal_permissions,fbmn_admin.user01_audit,
 futurebook.customers,futurebook.staging_access_requests,futurebook.user_access
 IN SHARE ROW EXCLUSIVE MODE;
SELECT md5(concat_ws('|',
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.auth_subject),'')) FROM fbmn_admin.principals t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.auth_subject,t.channel_code),'')) FROM fbmn_admin.principal_channels t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.auth_subject,t.permission_key),'')) FROM fbmn_admin.principal_permissions t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.id),'')) FROM fbmn_admin.user01_audit t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.id),'')) FROM futurebook.staging_access_requests t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.id),'')) FROM futurebook.user_access t)
)) AS fingerprint
\gset before_

-- The actual Auth foreign table is read only, with no direct application role
-- access. Fixture identities never leave this transaction/session.
SET LOCAL ROLE neondb_owner;
DO $fixtures$
DECLARE
 v_owner text;
 v_staff text;
 v_email text;
 v_customer_subject text;
 v_customer uuid;
 v_create_before bigint;
 v_update_before bigint;
BEGIN
 IF current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong fixture role'; END IF;
 SELECT p.auth_subject INTO STRICT v_owner FROM fbmn_admin.principals p
 WHERE p.role::text='owner' AND p.enabled;
 IF NOT EXISTS(SELECT 1 FROM neon_auth."user" u WHERE u.id::text=v_owner) THEN
   RAISE EXCEPTION 'Owner does not have a real Auth identity';
 END IF;
 -- Staff creation must never edit an existing principal. Reject ambiguous email.
 SELECT u.id::text,u.email INTO v_staff,v_email FROM neon_auth."user" u
 WHERE NOT EXISTS(SELECT 1 FROM fbmn_admin.principals p WHERE p.auth_subject=u.id::text)
   AND u.email=btrim(u.email) AND length(u.email) BETWEEN 3 AND 200
   AND (SELECT count(*) FROM neon_auth."user" d WHERE lower(d.email)=lower(u.email))=1
 ORDER BY u.id LIMIT 1;
 -- A separate customer fixture may already be a staff identity; it must not
 -- be the Owner or the staff fixture or have any access/open request.
 SELECT u.id::text INTO v_customer_subject FROM neon_auth."user" u
 WHERE u.id::text<>v_owner AND u.id::text IS DISTINCT FROM v_staff
   AND NOT EXISTS(SELECT 1 FROM futurebook.user_access a WHERE a.auth_subject=u.id::text)
   AND NOT EXISTS(SELECT 1 FROM futurebook.staging_access_requests r
     WHERE r.auth_subject=u.id::text AND r.status IN ('pending','approved','active'))
 ORDER BY EXISTS(SELECT 1 FROM fbmn_admin.principals p WHERE p.auth_subject=u.id::text),u.id LIMIT 1;
 SELECT c.id INTO v_customer FROM futurebook.customers c
 WHERE c.status='active' AND c.customer_code LIKE 'PR14-TEST-%'
 ORDER BY c.customer_code,c.id LIMIT 1;
 SELECT count(*) FILTER (WHERE a.action='create'),count(*) FILTER (WHERE a.action='update')
 INTO v_create_before,v_update_before
 FROM fbmn_admin.user01_audit a
 WHERE a.actor_subject=v_owner AND a.target_subject=v_staff AND a.role='viewer' AND NOT a.enabled;
 PERFORM set_config('fbmn.mutation_owner',v_owner,true);
 PERFORM set_config('fbmn.mutation_staff',coalesce(v_staff,''),true);
 PERFORM set_config('fbmn.mutation_email',coalesce(v_email,''),true);
 PERFORM set_config('fbmn.mutation_customer_subject',
   CASE WHEN v_customer IS NOT NULL THEN coalesce(v_customer_subject,'') ELSE '' END,true);
 PERFORM set_config('fbmn.mutation_customer',coalesce(v_customer::text,''),true);
 PERFORM set_config('fbmn.mutation_create_before',v_create_before::text,true);
 PERFORM set_config('fbmn.mutation_update_before',v_update_before::text,true);
 RAISE NOTICE 'Staff fixture available: %; distinct customer fixture available: %',
   v_staff IS NOT NULL,v_customer_subject IS NOT NULL AND v_customer IS NOT NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE EXCEPTION 'Fixture preflight failed (SQLSTATE %)',SQLSTATE;
END
$fixtures$;

-- Use the exact application role, not the superuser, for staff routine calls.
SET LOCAL ROLE fbmn_admin_http_staging;
DO $staff$
DECLARE
 v_owner text:=current_setting('fbmn.mutation_owner');
 v_staff text:=current_setting('fbmn.mutation_staff');
 v_email text:=current_setting('fbmn.mutation_email');
 v_created jsonb;
 v_updated jsonb;
 v_list jsonb;
 v_stage text:='role guard';
BEGIN
 IF current_user<>'fbmn_admin_http_staging' THEN RAISE EXCEPTION 'Wrong staff test role'; END IF;
 IF v_staff='' THEN RAISE NOTICE 'Staff mutation SKIPPED: no safe fixture'; RETURN; END IF;
 v_stage:='create disabled viewer';
 v_created:=fbmn_admin.user01_save_staff(v_owner,v_email,'viewer',false,
   ARRAY['admin.catalogue.read'],ARRAY['public_web'],NULL::integer);
 IF v_created IS DISTINCT FROM jsonb_build_object('id',v_staff,'role','viewer','enabled',false,
   'revision',1,'action','create') THEN RAISE EXCEPTION 'Unexpected create result'; END IF;
 v_stage:='update matching revision';
 v_updated:=fbmn_admin.user01_save_staff(v_owner,v_email,'viewer',false,
   ARRAY['admin.catalogue.read'],ARRAY['dealer_app'],1);
 IF v_updated IS DISTINCT FROM jsonb_build_object('id',v_staff,'role','viewer','enabled',false,
   'revision',2,'action','update') THEN RAISE EXCEPTION 'Unexpected update result'; END IF;
 v_stage:='stale revision denial';
 BEGIN
   PERFORM fbmn_admin.user01_save_staff(v_owner,v_email,'viewer',false,
     ARRAY['admin.catalogue.read'],ARRAY['public_web'],1);
   RAISE EXCEPTION 'Expected stale revision rejection';
 EXCEPTION WHEN SQLSTATE '40001' THEN
   IF SQLERRM<>'version conflict' THEN RAISE; END IF;
 END;
 v_stage:='unprivileged actor denial';
 BEGIN
   PERFORM fbmn_admin.user01_save_staff(v_staff,v_email,'viewer',false,
     ARRAY['admin.catalogue.read'],ARRAY['public_web'],2);
   RAISE EXCEPTION 'Expected actor rejection';
 EXCEPTION WHEN SQLSTATE '42501' THEN
   IF SQLERRM<>'forbidden' THEN RAISE; END IF;
 END;
 v_stage:='staff list projection';
 v_list:=fbmn_admin.user01_list_staff(v_owner);
 IF (SELECT count(*) FROM jsonb_array_elements(v_list) j
     WHERE j->>'id'=v_staff)<>1
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_list) j
     WHERE j->>'id'=v_staff AND j->>'role'='viewer' AND j->'enabled'='false'::jsonb
       AND j->'revision'='2'::jsonb AND j->'permissions'='["admin.catalogue.read"]'::jsonb
       AND j->'channels'='["dealer_app"]'::jsonb) THEN
   RAISE EXCEPTION 'Unexpected staff list';
 END IF;
 RAISE NOTICE 'Staff create/update, stale revision 40001, denied actor 42501 and staff list PASS';
EXCEPTION WHEN OTHERS THEN
 RAISE EXCEPTION 'Staff mutation failed at % (SQLSTATE %)',v_stage,SQLSTATE;
END
$staff$;

-- Only neondb_owner invokes the existing customer approval routines.
SET LOCAL ROLE neondb_owner;
DO $customer$
DECLARE
 v_owner text:=current_setting('fbmn.mutation_owner');
 v_staff text:=current_setting('fbmn.mutation_staff');
 v_subject text:=current_setting('fbmn.mutation_customer_subject');
 v_customer uuid:=nullif(current_setting('fbmn.mutation_customer'),'')::uuid;
 v_request uuid;
 v_approved boolean;
 v_until timestamptz;
 v_stage text:='audit verification';
BEGIN
 IF current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong customer test role'; END IF;
 IF v_staff<>'' THEN
   IF NOT EXISTS(SELECT 1 FROM fbmn_admin.principals p WHERE p.auth_subject=v_staff
       AND p.role::text='viewer' AND NOT p.enabled AND p.revision=2)
     OR (SELECT count(*) FROM fbmn_admin.user01_audit a WHERE a.actor_subject=v_owner
       AND a.target_subject=v_staff AND a.action='create' AND a.role='viewer' AND NOT a.enabled)
       <>current_setting('fbmn.mutation_create_before')::bigint+1
     OR (SELECT count(*) FROM fbmn_admin.user01_audit a WHERE a.actor_subject=v_owner
       AND a.target_subject=v_staff AND a.action='update' AND a.role='viewer' AND NOT a.enabled)
       <>current_setting('fbmn.mutation_update_before')::bigint+1 THEN
     RAISE EXCEPTION 'Staff audit or saved state mismatch';
   END IF;
   RAISE NOTICE 'Staff audit PASS';
 END IF;
 IF v_subject='' OR v_customer IS NULL THEN
   RAISE NOTICE 'Customer mutation SKIPPED: no safe distinct fixture'; RETURN;
 END IF;
 v_stage:='customer fixture recheck';
 IF v_subject=v_staff OR v_subject=v_owner
   OR EXISTS(SELECT 1 FROM futurebook.user_access a WHERE a.auth_subject=v_subject)
   OR EXISTS(SELECT 1 FROM futurebook.staging_access_requests r WHERE r.auth_subject=v_subject
      AND r.status IN ('pending','approved','active'))
   OR NOT EXISTS(SELECT 1 FROM futurebook.customers c WHERE c.id=v_customer
      AND c.status='active' AND c.customer_code LIKE 'PR14-TEST-%') THEN
   RAISE EXCEPTION 'Customer fixture is no longer eligible';
 END IF;
 INSERT INTO futurebook.staging_access_requests
   (auth_subject,requested_role,customer_id,request_reason,requested_by,status)
 VALUES(v_subject,'customer',v_customer,'VPS rollback verifier','fbmn-rehearsal-requester','pending')
 RETURNING id INTO v_request;
 v_stage:='requester cannot self approve';
 BEGIN
   PERFORM futurebook.approve_staging_customer_request(v_request,'fbmn-rehearsal-requester');
   RAISE EXCEPTION 'Expected self approval rejection';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
   IF SQLERRM<>'Requester cannot approve own request' THEN RAISE; END IF;
 END;
 v_stage:='activation before approval';
 BEGIN
   PERFORM futurebook.activate_staging_customer_request(v_request,'fbmn-rehearsal-reviewer');
   RAISE EXCEPTION 'Expected unapproved activation rejection';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
   IF SQLERRM<>'A separate approved customer request is required' THEN RAISE; END IF;
 END;
 v_stage:='separate approval';
 v_approved:=futurebook.approve_staging_customer_request(v_request,'fbmn-rehearsal-reviewer');
 IF v_approved IS DISTINCT FROM true
   OR NOT EXISTS(SELECT 1 FROM futurebook.staging_access_requests r WHERE r.id=v_request
      AND r.status='approved' AND r.approved_by='fbmn-rehearsal-reviewer' AND r.approved_at IS NOT NULL) THEN
   RAISE EXCEPTION 'Approval result mismatch';
 END IF;
 v_stage:='activation and expiry';
 v_until:=futurebook.activate_staging_customer_request(v_request,'fbmn-rehearsal-reviewer');
 IF v_until IS DISTINCT FROM now()+interval '30 minutes'
   OR NOT EXISTS(SELECT 1 FROM futurebook.staging_access_requests r WHERE r.id=v_request
      AND r.status='active' AND r.activated_at IS NOT NULL AND r.grant_expires_at=v_until)
   OR NOT EXISTS(SELECT 1 FROM futurebook.user_access a WHERE a.auth_subject=v_subject
      AND a.role='customer' AND a.customer_id=v_customer AND a.is_active
      AND a.granted_by='PR15:'||v_request::text AND a.expires_at=v_until) THEN
   RAISE EXCEPTION 'Activation result mismatch';
 END IF;
 RAISE NOTICE 'Customer self-approval denial, unapproved activation denial, approval, activation and 30 minute expiry PASS';
EXCEPTION WHEN OTHERS THEN
 RAISE EXCEPTION 'Customer mutation failed at % (SQLSTATE %)',v_stage,SQLSTATE;
END
$customer$;
RESET ROLE;
SELECT current_setting('fbmn.mutation_staff')<>'' AS staff_ready,
 current_setting('fbmn.mutation_customer_subject')<>'' AS customer_ready
\gset mutation_
-- Even when all assertions pass, the test transaction MUST never persist.
ROLLBACK;

-- The only allowed non-transactional side effect is staff audit identity
-- sequence advancement. Compare the six affected table row sets, not sequence
-- values; NEVER reset a sequence to hide advancement.
BEGIN READ ONLY;
SET LOCAL statement_timeout='25s';
SET LOCAL TIME ZONE 'UTC';
SELECT md5(concat_ws('|',
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.auth_subject),'')) FROM fbmn_admin.principals t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.auth_subject,t.channel_code),'')) FROM fbmn_admin.principal_channels t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.auth_subject,t.permission_key),'')) FROM fbmn_admin.principal_permissions t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.id),'')) FROM fbmn_admin.user01_audit t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.id),'')) FROM futurebook.staging_access_requests t),
 (SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY t.id),'')) FROM futurebook.user_access t)
)) AS fingerprint
\gset after_
SELECT :'before_fingerprint'=:'after_fingerprint' AS rollback_same,
 :'mutation_staff_ready'::boolean AND :'mutation_customer_ready'::boolean AS complete
\gset mutation_
ROLLBACK;
\unset before_fingerprint
\unset after_fingerprint
\if :mutation_rollback_same
 \echo 'Mutation rollback row parity PASS (six tables; audit sequence may advance)'
\else
 DO $rollback_failed$ BEGIN RAISE EXCEPTION 'Mutation rollback row parity mismatch'; END $rollback_failed$;
\endif
\if :mutation_complete
 \echo 'FBMN VPS REHEARSAL MUTATION PASS'
\else
 DO $incomplete$ BEGIN RAISE EXCEPTION 'Mutation acceptance incomplete: no safe fixture for at least one test'; END $incomplete$;
\endif
