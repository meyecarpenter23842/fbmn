/** Rehearsal-only PostgreSQL diagnostic queries. Never execute comment text.
 * A separately provisioned fbmn_ops_readonly role and Hyperdrive are required.
 * Only aggregate data and catalog metadata; no raw customer/NET/Auth data.
 */
const EXPECTED_ROLE = "fbmn_ops_readonly";
const EXPECTED_DB = "fbmn_rehearsal";
const schemas = "('fbmn_admin','fbmn_catalog','fbmn_catalog_private','fbmn_public','futurebook')";
const queries = new Map([
  ["health", "SELECT current_setting('server_version_num')::int AS server_version_num"],
  ["schema", "SELECT n.nspname AS schema, count(*) FILTER (WHERE c.relkind IN ('r','p'))::int AS tables, count(*) FILTER (WHERE c.relkind='v')::int AS views, count(*) FILTER (WHERE c.relkind='S')::int AS sequences FROM pg_catalog.pg_namespace n LEFT JOIN pg_catalog.pg_class c ON c.relnamespace=n.oid WHERE n.nspname IN " + schemas + " GROUP BY n.nspname ORDER BY n.nspname"],
  ["counts", "SELECT schema_name, row_count FROM fbmn_ops.counts() ORDER BY schema_name"],
  ["activity", "SELECT numbackends::int AS connections, xact_commit, xact_rollback, deadlocks, (SELECT count(*) FROM pg_catalog.pg_locks WHERE database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database()) AND NOT granted) AS waiting_locks FROM pg_catalog.pg_stat_database WHERE datname=current_database()"],
  ["session", "SELECT allowed, denied, last_allowed_epoch FROM fbmn_ops.session_summary()"],
]);
export async function runOpsDbCheck(client, check) {
  if (!queries.has(check)) throw Error("Unsupported DB check");
  const started = Date.now();
  let inTransaction = false;
  try {
    await client.query("BEGIN READ ONLY");
    inTransaction = true;
    await client.query("SET LOCAL statement_timeout = '4000ms'");
    await client.query("SET LOCAL lock_timeout = '1000ms'");
    const {rows} = await client.query("SELECT current_user AS role, current_database() AS db, current_setting('transaction_read_only') AS read_only");
    if (rows.length !== 1 || rows[0].role !== EXPECTED_ROLE ||
        rows[0].db !== EXPECTED_DB || rows[0].read_only !== "on")
      throw Error("Unexpected database identity");
    const result = await client.query(queries.get(check));
    const report = {target: "rehearsal", check, latency_ms: Date.now()-started, rows: result.rows};
    await client.query("ROLLBACK");
    inTransaction = false;
    return report;
  } finally {
    if (inTransaction) await client.query("ROLLBACK").catch(()=>{});
  }
}
