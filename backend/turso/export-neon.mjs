#!/usr/bin/env node
/**
 * Owner-authorized read-only Neon snapshot. No schema/data writes.
 * Output is AES-256-GCM encrypted; never commit the output or passphrase.
 */
import { Client, types } from "pg";
import { verifyProductionSource, writeExclusiveArchive } from "./backup-guards.mjs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSnapshot, encodePgCell, encryptSnapshot, quoteIdentifier, snapshotPgTypes, validateSnapshot } from "./snapshot.mjs";

const TABLES = `
SELECT n.nspname AS schema_name, c.relname AS table_name
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE (c.relkind = 'p' OR (c.relkind = 'r' AND NOT c.relispartition))
  AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND n.nspname NOT LIKE 'pg_temp%'
ORDER BY n.nspname,c.relname`;
const COLUMNS = `
SELECT a.attname AS name, a.atttypid AS type_oid,
       pg_catalog.format_type(a.atttypid,a.atttypmod) AS pg_type,
       a.attnotnull AS required, a.attidentity AS identity,
       pg_catalog.pg_get_expr(d.adbin,d.adrelid) AS default_sql
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
WHERE n.nspname=$1 AND c.relname=$2 AND a.attnum>0 AND NOT a.attisdropped
ORDER BY a.attnum`;
const OBJECTS = `
SELECT n.nspname AS schema_name, 'view' AS kind, c.relname AS name,
       pg_catalog.pg_get_viewdef(c.oid,true) AS definition
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind IN ('v','m')
  AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
UNION ALL
SELECT n.nspname, 'function', p.proname,
       pg_catalog.pg_get_functiondef(p.oid)
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE p.prokind='f' AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
ORDER BY schema_name,kind,name`;
const CONSTRAINTS = `
SELECT n.nspname AS schema_name,c.relname AS table_name,
  con.conname AS name,con.contype AS kind,pg_catalog.pg_get_constraintdef(con.oid) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid=con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname NOT IN ('pg_catalog','information_schema')
ORDER BY schema_name,table_name,name`;
const INDEXES = `
SELECT schemaname AS schema_name,tablename AS table_name,indexname AS name,indexdef AS definition
FROM pg_catalog.pg_indexes
WHERE schemaname NOT IN ('pg_catalog','information_schema')
ORDER BY schemaname,tablename,indexname`;

function credentials() {
  const connectionString = process.env.FBMN_NEON_EXPORT_URL;
  const passphrase = process.env.FBMN_EXPORT_PASSPHRASE;
  const outputPath = process.env.FBMN_EXPORT_PATH;
  const apiKey = process.env.FBMN_NEON_API_KEY;
  if (!connectionString || !passphrase || !outputPath || !apiKey) throw new Error("missing_configuration");
  let url;
  try { url = new URL(connectionString); } catch { throw new Error("invalid_neon_url"); }
  if (!["postgres:","postgresql:"].includes(url.protocol) ||
      !(url.hostname === "neon.tech" || url.hostname.endsWith(".neon.tech")) ||
      !url.username || !url.password) throw new Error("invalid_neon_url");
  if (passphrase.length < 16) throw new Error("weak_export_passphrase");
  if (!outputPath.endsWith(".enc.json")) throw new Error("output_must_end_in_enc_json");
  return { connectionString, passphrase, outputPath, apiKey };
}

export async function exportNeon(client,source) {
  if (!source?.project_id || !source?.branch_id || !source?.endpoint_id || !source?.database)
    throw new Error("production_source_not_verified");
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await client.query("SET LOCAL DateStyle TO 'ISO, YMD'");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const meta = await client.query("SELECT current_database() AS database, current_user AS runtime_role");
    if (meta.rows[0]?.database !== source.database) throw new Error("database_identity_mismatch");
    const tables = (await client.query(TABLES)).rows;
    if (!tables.some(t => t.schema_name.startsWith("fbmn_")))
      throw new Error("No FBMN tables found; refusing wrong source");
    const [objects, constraints, indexes] = await Promise.all([
      client.query(OBJECTS), client.query(CONSTRAINTS), client.query(INDEXES)
    ]);
    const exported = [];
    for (const table of tables) {
      const { schema_name: schema, table_name: name } = table;
      const columns = (await client.query(COLUMNS,[schema,name])).rows;
      const result = await client.query({
        text: "SELECT * FROM " + quoteIdentifier(schema) + "." + quoteIdentifier(name),
        rowMode: "array",
        types: snapshotPgTypes((oid, format) => types.getTypeParser(oid, format))
      });
      if (result.fields.length !== columns.length ||
          result.fields.some((f,i) => f.name !== columns[i].name))
        throw new Error("Column mismatch for " + schema + "." + name);
      exported.push({
        schema,name,columns,
        rows: result.rows.map(row => row.map((value,i) => encodePgCell(value,columns[i].type_oid)))
      });
    }
    const snapshot = createSnapshot({
      exported_at: new Date().toISOString(), source: "neon-postgresql",
      database: meta.rows[0].database, role: meta.rows[0].runtime_role,
      project_id: source.project_id, branch_id: source.branch_id, endpoint_id: source.endpoint_id,
      objects: objects.rows, constraints: constraints.rows, indexes: indexes.rows,
      warning: "Data snapshot only; Postgres functions/Auth/roles cannot run in Turso without porting."
    }, exported);
    validateSnapshot(snapshot);
    await client.query("COMMIT");
    return snapshot;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function main() {
  const cfg = credentials();
  const source = await verifyProductionSource(cfg.connectionString,cfg.apiKey);
  const client = new Client({
    host:source.host,port:5432,database:source.database,user:source.user,password:source.password,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 15000, query_timeout: 60000, statement_timeout: 60000
  });
  try {
    await client.connect();
    const snapshot = await exportNeon(client,source);
    const encrypted = encryptSnapshot(snapshot, cfg.passphrase);
    await writeExclusiveArchive(cfg.outputPath,encrypted);
    const summary = validateSnapshot(snapshot);
    console.log(JSON.stringify({ status: "encrypted_snapshot_created", ...summary }));
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch(e => {
    // Never echo URLs, passwords, SQL parameters, customer records or tokens.
    console.error("Neon export failed; verify local archive state privately:", e?.code || "blocked_or_invalid");
    process.exitCode = 1;
  });
