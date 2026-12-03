-- Fixed read-only aggregate inventory via local peer postgres on the VPS.
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL lock_timeout='1s';
DO $guard$
BEGIN
 IF current_database()<>'fbmn_live' OR current_user<>'postgres'
    OR session_user<>'postgres' OR inet_client_addr() IS NOT NULL
    OR current_setting('server_version_num')<>'180007'
    OR current_setting('transaction_read_only')<>'on' THEN
   RAISE EXCEPTION 'Wrong VPS identity';
 END IF;
END
$guard$;
SELECT 'FBMN_VPS_PREFLIGHT_V1';
SELECT 'server_version='||current_setting('server_version_num');
SELECT 'ops_role_exists='||count(*) FROM pg_roles WHERE rolname='fbmn_ops_live_readonly';
SELECT 'ops_role_login='||count(*) FROM pg_roles WHERE rolname='fbmn_ops_live_readonly' AND rolcanlogin;
SELECT 'ops_schema_exists='||count(*) FROM pg_namespace WHERE nspname='fbmn_ops';
SELECT 'ops_other_connect='||count(*) FROM pg_roles r CROSS JOIN pg_database d
 WHERE r.rolname='fbmn_ops_live_readonly' AND d.datallowconn AND d.datname<>'fbmn_live'
 AND has_database_privilege(r.oid,d.oid,'CONNECT');
SELECT 'listen_nonloopback='||count(*) FROM regexp_split_to_table(current_setting('listen_addresses'),',') AS a(addr)
 WHERE btrim(a.addr) NOT IN ('','localhost','127.0.0.1','::1');
SELECT 'hba_invalid='||count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL;
SELECT 'hba_nonloopback='||count(*) FROM pg_hba_file_rules WHERE type LIKE 'host%'
 AND NOT COALESCE((address='127.0.0.1' AND netmask='255.255.255.255')
   OR (address='::1' AND netmask='ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'),false);
SELECT 'hba_broad_loopback='||count(*) FROM pg_hba_file_rules WHERE type LIKE 'host%'
 AND 'all'=ANY(database) AND 'all'=ANY(user_name)
 AND address IN ('127.0.0.1','::1');
SELECT 'admin_allowed_24h='||count(*) FROM fbmn_admin.audit_events
 WHERE action='session.read' AND outcome='allowed' AND created_at>=now()-interval '24 hours';
SELECT 'admin_last_allowed_epoch='||COALESCE(extract(epoch FROM max(created_at))::bigint,0)
 FROM fbmn_admin.audit_events WHERE action='session.read' AND outcome='allowed';
SELECT 'admin_connections='||count(*) FROM pg_stat_activity
 WHERE datname=current_database() AND usename='fbmn_admin_http_staging';
SELECT 'public_connections='||count(*) FROM pg_stat_activity
 WHERE datname=current_database() AND usename='fbmn_p5_public_login';
SELECT 'ceo_connections='||count(*) FROM pg_stat_activity
 WHERE datname=current_database() AND usename='fbmn_ceo_push_login';
ROLLBACK;
