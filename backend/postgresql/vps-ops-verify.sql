-- Local no-login role functional test. Not a live Hyperdrive LOGIN proof.
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL lock_timeout='1s';
DO $guard$
BEGIN
 IF current_database()<>'fbmn_live' OR current_user<>'postgres'
    OR session_user<>'postgres' OR inet_client_addr() IS NOT NULL
    OR current_setting('server_version_num')<>'180007'
    OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fbmn_ops_live_readonly'
      AND NOT rolcanlogin AND NOT rolsuper AND NOT rolinherit) THEN
   RAISE EXCEPTION 'Wrong local OPS verification identity';
 END IF;
END
$guard$;
SET LOCAL ROLE fbmn_ops_live_readonly;
SELECT 'ops_aggregate_schemas='||count(*) FROM fbmn_ops.counts();
SELECT 'ops_aggregate_sessions='||count(*) FROM fbmn_ops.session_summary();
ROLLBACK;
