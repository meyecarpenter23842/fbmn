import { types } from "pg";
import {canonicalFreezeInstant} from "./freeze-provenance.mjs";
import { assertTableInventory } from "./production-inventory.mjs";
import { createSnapshot, encodePgCell, quoteIdentifier, snapshotPgTypes, validateSnapshot } from "./snapshot.mjs";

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
       a.attgenerated AS generated,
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

// Sequence state is not transactional in PostgreSQL. Capture it after row
// reads, retain it inside the encrypted snapshot, and freeze writers before
// any final cutover. No sequence is advanced or changed by this reader.
const BUSINESS_SEQUENCES = `
SELECT n.nspname AS schema_name,c.relname AS table_name,a.attname AS column_name,
       ns.nspname AS sequence_schema,s.relname AS sequence_name,
       ps.seqincrement::text AS increment,ps.seqcycle AS cycle
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
JOIN pg_depend d ON d.refobjid=c.oid AND d.refobjsubid=a.attnum
 AND d.classid='pg_class'::regclass AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i')
JOIN pg_class s ON s.oid=d.objid AND s.relkind='S'
JOIN pg_namespace ns ON ns.oid=s.relnamespace
JOIN pg_sequence ps ON ps.seqrelid=s.oid
WHERE n.nspname IN ('fbmn_admin','fbmn_catalog','fbmn_catalog_private','fbmn_public','futurebook')
ORDER BY 1,2,3`;
export async function captureBusinessSequences(client) {
  const sequences=[];
  for(const s of (await client.query(BUSINESS_SEQUENCES)).rows){
    const result=await client.query("SELECT last_value::text AS last_value,is_called FROM "+quoteIdentifier(s.sequence_schema)+"."+quoteIdentifier(s.sequence_name));
    if(result.rows.length!==1||!/^[-]?\d+$/.test(result.rows[0].last_value)||typeof result.rows[0].is_called!=="boolean")
      throw Error("sequence_state_unavailable");
    sequences.push({...s,last_value:result.rows[0].last_value,is_called:result.rows[0].is_called});
  }
  return sequences;
}

export async function exportNeon(client,source,{sourceFreezeAt=null}={}) {
  // A final migration export is valid only when business writers were frozen
  // BEFORE the source repeatable-read transaction started. Regular backups do
  // not claim this and are never eligible for APPLY.
  const marked=sourceFreezeAt===null?null:canonicalFreezeInstant(sourceFreezeAt);
  if (!source?.project_id || !source?.branch_id || !source?.endpoint_id || !source?.database)
    throw new Error("production_source_not_verified");
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await client.query("SET LOCAL DateStyle TO 'ISO, YMD'");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query("SET LOCAL row_security TO off");
    let sourceTransactionStartedAt=null;
    if(marked!==null){
      const clock=await client.query(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS source_transaction_started_at`);
      sourceTransactionStartedAt=canonicalFreezeInstant(clock.rows?.[0]?.source_transaction_started_at);
      if(sourceTransactionStartedAt<marked)throw Error("source_export_started_before_freeze");
    }
    const meta = await client.query("SELECT current_database() AS database, current_user AS runtime_role");
    if (meta.rows[0]?.database !== source.database) throw new Error("database_identity_mismatch");
    const tables = (await client.query(TABLES)).rows;
    // Both supported export paths must enforce the reviewed production inventory.
    assertTableInventory(tables);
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
    // Exact PostgreSQL C.UTF-8 expression-index keys, encrypted with the rows.
    // Do not recompute them with SQLite's ASCII-only lower/upper at import.
    const catalogueKeys = {
      skus: (await client.query("SELECT sku_cong_ty, upper(sku_cong_ty) AS fold_key FROM fbmn_catalog.skus ORDER BY sku_cong_ty")).rows,
      categories: (await client.query("SELECT id::text AS id, lower(category_label) AS fold_key FROM fbmn_catalog.categories ORDER BY id")).rows
    };
    const identitySequences=await captureBusinessSequences(client);
    const snapshot = createSnapshot({
      exported_at: new Date().toISOString(), source: "neon-postgresql",
      ...(marked!==null?{source_freeze_at:marked,
        source_freeze_attestation:"writes_frozen_before_export",
        source_transaction_started_at:sourceTransactionStartedAt}:{}),
      database: meta.rows[0].database, role: meta.rows[0].runtime_role,
      project_id: source.project_id, branch_id: source.branch_id, endpoint_id: source.endpoint_id,
      production_branch_name:source.production_branch_name??null,
      production_branch_verified:source.production_branch_verified===true,
      objects: objects.rows, constraints: constraints.rows, indexes: indexes.rows,
      catalogue_index_keys: catalogueKeys, identity_sequences: identitySequences,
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

