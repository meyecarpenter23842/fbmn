#!/usr/bin/env node
/**
 * Stage a verified encrypted Neon snapshot in EMPTY Turso, never switch traffic.
 * Tables are prefixed with original PG schema names. This is a LANDING ZONE,
 * not the final business schema / Auth / public- or private-API implementation.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decryptSnapshot, decodeCell, quoteIdentifier, validateSnapshot } from "./snapshot.mjs";

export const landingName = table => {
  if (!table?.schema || !table?.name || typeof table.schema !== "string" || typeof table.name !== "string")
    throw new Error("Missing source table identity");
  return "fbmn_import__" + table.schema + "__" + table.name;
};

export function sqliteType(pgType) {
  const type = String(pgType || "").toLowerCase().trim();
  if (/^(smallint|integer|bigint|int2|int4|int8|boolean)$/.test(type)) return "INTEGER";
  if (/^(real|double precision|float4|float8)$/.test(type)) return "REAL";
  if (type === "bytea") return "BLOB";
  if (/^(numeric|decimal)(?:\s*\(\s*\d+\s*,\s*\d+\s*\))?$/.test(type)) return "TEXT";
  if (/^(text|uuid|date|timestamp.*|time.*|json|jsonb|citext|inet|character.*|varchar.*|bpchar.*)$/.test(type) ||
      /\[\s*\]$/.test(type) || /^[a-z_][a-z\d_]*\.[a-z_][a-z\d_]*$/.test(type))
    return "TEXT";
  throw new Error("Unsupported source PG type " + type);
}

export function sqliteValue(encoded, pgType) {
  const value = decodeCell(encoded);
  if (value === null) return null;
  const type = String(pgType).toLowerCase().trim();
  const affinity = sqliteType(type);
  if (type.endsWith("[]") || type === "json" || type === "jsonb")
    return JSON.stringify(value);
  if (type === "boolean") {
    if (value !== true && value !== false) throw new Error("Invalid boolean");
    return value ? 1 : 0;
  }
  if (/^(smallint|integer|bigint|int2|int4|int8)$/.test(type)) {
    const n = BigInt(value);
    if (n > 9223372036854775807n || n < -9223372036854775808n)
      throw new Error("SQLite 64-bit overflow");
    return n;
  }
  if (affinity === "REAL") {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error("Nonfinite real");
    return n;
  }
  if (affinity === "BLOB") {
    if (!Buffer.isBuffer(value)) throw new Error("Invalid bytea value");
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "string") throw new Error("Unexpected source scalar for " + type);
  return value;
}

export function prepareLandingTable(table) {
  if (!Array.isArray(table?.columns) || table.columns.length === 0)
    throw new Error("Invalid source table columns");
  const names = new Set();
  const fields = table.columns.map(column => {
    if (!column?.name || names.has(column.name)) throw new Error("Duplicate/missing column");
    names.add(column.name);
    return quoteIdentifier(column.name) + " " + sqliteType(column.pg_type);
  });
  const name = quoteIdentifier(landingName(table));
  const placeholders = table.columns.map(() => "?").join(",");
  return {
    name: landingName(table),
    create: "CREATE TABLE " + name + " (" + fields.join(",") + ")",
    insert: "INSERT INTO " + name + " (" + table.columns.map(c => quoteIdentifier(c.name)).join(",") + ") VALUES (" + placeholders + ")"
  };
}

function configuration() {
  const path = process.env.FBMN_EXPORT_PATH;
  const passphrase = process.env.FBMN_EXPORT_PASSPHRASE;
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!path?.endsWith(".enc.json") || !passphrase || !url || !authToken ||
      process.env.FBMN_LANDING_CONFIRM !== "fbmn-production")
    throw new Error("missing_configuration_or_landing_confirmation");
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("invalid_target_url"); }
  if (parsed.protocol !== "libsql:" || !parsed.hostname.startsWith("fbmn-production-") ||
      !parsed.hostname.endsWith(".turso.io") || parsed.username || parsed.password)
    throw new Error("unexpected_turso_target");
  return { path, passphrase, url, authToken };
}

export async function importLanding(db, snapshot) {
  validateSnapshot(snapshot);
  const existing = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' LIMIT 1");
  if (existing.rows.length) throw new Error("Target is not empty: refusing to modify");
  const sourceTables = new Set();
  for (const table of snapshot.tables) {
    const name = landingName(table);
    if (sourceTables.has(name)) throw new Error("Ambiguous target table name");
    sourceTables.add(name);
    prepareLandingTable(table); // prevalidate all types before any writes
    for (const row of table.rows) {
      if (row.length !== table.columns.length) throw new Error("Invalid row");
      row.forEach((cell,i) => sqliteValue(cell,table.columns[i].pg_type));
    }
  }
  await db.execute("CREATE TABLE fbmn_migration_landing (source_table TEXT PRIMARY KEY, row_count INTEGER NOT NULL, source_sha256 TEXT NOT NULL, completed_at TEXT NOT NULL, status TEXT NOT NULL)");
  for (const table of snapshot.tables) {
    const ddl = prepareLandingTable(table);
    await db.execute(ddl.create);
    for (let i=0;i<table.rows.length;i+=50) {
      const batch = table.rows.slice(i,i+50).map(row => ({
        sql: ddl.insert, args:row.map((cell,j) => sqliteValue(cell,table.columns[j].pg_type))
      }));
      await db.batch(batch,"write");
    }
    const count = await db.execute("SELECT count(*) AS n FROM " + quoteIdentifier(ddl.name));
    if (BigInt(count.rows[0].n) !== BigInt(table.row_count))
      throw new Error("Import count mismatch");
    await db.execute({
      sql:"INSERT INTO fbmn_migration_landing (source_table,row_count,source_sha256,completed_at,status) VALUES (?,?,?,?,?)",
      args:[table.schema + "." + table.name,table.row_count,table.row_sha256,new Date().toISOString(),"landing_only"]
    });
  }
  return { tables: snapshot.tables.length, rows: snapshot.tables.reduce((sum,t) => sum+t.row_count,0), status:"landing_only" };
}

async function main(){
  const config = configuration();
  const snapshot = decryptSnapshot(await readFile(config.path,"utf8"),config.passphrase);
  const { createClient } = await import("@libsql/client");
  const db = createClient({ url:config.url,authToken:config.authToken,intMode:"bigint" });
  try {
    const report=await importLanding(db,snapshot);
    console.log(JSON.stringify(report));
  } finally { db.close(); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch(()=>{ console.error("Turso landing import failed; check target state privately");process.exitCode=1;});
