#!/usr/bin/env node
/**
 * Stage a verified encrypted Neon snapshot in EMPTY Turso, never switch traffic.
 * Tables are prefixed with original PG schema names. This is a LANDING ZONE,
 * not the final business schema / Auth / public- or private-API implementation.
 */
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decryptSnapshot, decodeCell, quoteIdentifier, validateSnapshot, SNAPSHOT_VERSION } from "./snapshot.mjs";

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

// Canonical, sortable UTC with PostgreSQL microsecond precision.
export function normalizePgTimestamp(value, pgType) {
  if (typeof value !== "string") throw new Error("Timestamp requires lossless raw PostgreSQL text");
  const m=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(\+00(?::?00)?|Z)?$/.exec(value);
  if (!m) throw new Error("Invalid PostgreSQL timestamp");
  const [,day,hour,minute,second,fraction="",zone]=m;
  const [year,month,dayOfMonth]=day.split("-").map(Number);
  const leap=year%4===0&&(year%100!==0||year%400===0);
  const days=[0,31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  if (!year||month<1||month>12||dayOfMonth<1||dayOfMonth>days[month]||
      Number(hour)>23||Number(minute)>59||Number(second)>59)
    throw new Error("Invalid PostgreSQL timestamp");
  const zoned=/^(?:timestamptz|timestamp(?:\(\d+\))? with time zone)$/.test(pgType);
  if (zoned !== Boolean(zone)) throw new Error("Unexpected PostgreSQL timestamp timezone");
  return day+"T"+hour+":"+minute+":"+second+"."+fraction.padEnd(6,"0")+"Z";
}

export function sqliteValue(encoded, pgType) {
  const type = String(pgType).toLowerCase().trim();
  const affinity = sqliteType(type);
  if (type === "json" || type === "jsonb") {
    // Only SQL NULL or raw PostgreSQL JSON text is lossless. Legacy JS
    // objects/scalars may already have lost precision or JSON-null identity.
    if (encoded?.[0] !== "pg_json" && encoded?.[0] !== "null")
      throw new Error("JSON requires lossless pg_json encoding; re-export snapshot");
    return decodeCell(encoded);
  }
  const value = decodeCell(encoded);
  if (value === null) return null;
  if (type.endsWith("[]")) return JSON.stringify(value);
  if (type === "date") {
    // Old snapshots that tagged DATE as timestamp may already have lost the
    // calendar date. Fail closed; a fresh read-only export is required.
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      throw new Error("DATE must be exported as YYYY-MM-DD");
    return value;
  }
  if (/^(?:timestamp|timestamptz)/.test(type)) return normalizePgTimestamp(value,type);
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

// Canonical values are deliberately typed: text "01", integer 1, SQL NULL,
// JSON text "null" and BLOBs must remain different after the target readback.
function canonicalLandingValue(value, column) {
  if (value === null) return ["null"];
  const affinity=sqliteType(column.pg_type);
  if (affinity==="INTEGER") {
    if (typeof value!=="bigint" && !(typeof value==="number" && Number.isSafeInteger(value)))
      throw new Error("Invalid target integer");
    return ["integer",BigInt(value).toString()];
  }
  if (affinity==="REAL") {
    if (typeof value!=="number" || !Number.isFinite(value))
      throw new Error("Invalid target real");
    return ["real",String(value)];
  }
  if (affinity==="BLOB") {
    if (value instanceof ArrayBuffer) return ["blob",Buffer.from(value).toString("base64")];
    if (ArrayBuffer.isView(value))
      return ["blob",Buffer.from(value.buffer,value.byteOffset,value.byteLength).toString("base64")];
    throw new Error("Invalid target blob");
  }
  if (typeof value!=="string") throw new Error("Invalid target text");
  return ["text",value];
}
const sha256=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function rowDigest(columns,row) {
  if (row.length!==columns.length) throw new Error("Target row shape mismatch");
  return sha256(columns.map((column,i)=>canonicalLandingValue(row[i],column)));
}
export function landingChecksum(columns,rows) {
  return sha256(rows.map(row=>rowDigest(columns,row)).sort());
}
async function verifyLandingReadback(tx,table,ddl) {
  const expected=landingChecksum(table.columns,table.rows.map(row=>
    row.map((cell,i)=>sqliteValue(cell,table.columns[i].pg_type))));
  const names=new Set(table.columns.map(c=>c.name.toLowerCase()));
  const rowid=["rowid","_rowid_","oid"].find(name=>!names.has(name));
  if (!rowid) throw new Error("No unshadowed landing rowid");
  const select="SELECT "+table.columns.map(c=>quoteIdentifier(c.name)).join(",")+
    " FROM "+quoteIdentifier(ddl.name)+" ORDER BY "+rowid+" LIMIT ? OFFSET ?";
  const digests=[];
  for (let offset=0;offset<table.row_count;offset+=50) {
    const limit=Math.min(50,table.row_count-offset);
    const result=await tx.execute({sql:select,args:[limit,offset]});
    if (result.rows.length!==limit) throw new Error("Import readback count mismatch");
    for (const row of result.rows) {
      const values=table.columns.map((_,i)=>row[i]);
      digests.push(rowDigest(table.columns,values));
    }
  }
  const actual=sha256(digests.sort());
  if (actual!==expected) throw new Error("Import destination checksum mismatch");
  return { expected,actual };
}

import { tursoTargetConfig as targetConfig } from "./target-config.mjs";
export const tursoTargetConfig = (env=process.env) => targetConfig(env);

function configuration() {
  const path = process.env.FBMN_EXPORT_PATH;
  const passphrase = process.env.FBMN_EXPORT_PASSPHRASE;
  if (!path?.endsWith(".enc.json") || !passphrase ||
      process.env.FBMN_LANDING_CONFIRM !== "fbmn-production")
    throw new Error("missing_configuration_or_landing_confirmation");
  return { path, passphrase, ...tursoTargetConfig() };
}

const BUSINESS_SCHEMAS = new Set([
  "fbmn_admin", "fbmn_catalog", "fbmn_catalog_private", "fbmn_public", "futurebook"
]);

export async function importLanding(db, snapshot) {
  validateSnapshot(snapshot);
  if (snapshot.version !== SNAPSHOT_VERSION)
    throw new Error("Legacy snapshot cannot be imported; re-export from PostgreSQL");
  const tables = [];
  let auth_tables_excluded = 0;
  // Complete scope/type validation before even opening a write transaction.
  for (const table of snapshot.tables) {
    if (table.schema === "neon_auth") {
      auth_tables_excluded++;
      continue;
    }
    if (!BUSINESS_SCHEMAS.has(table.schema))
      throw new Error("Unapproved source schema");
    tables.push(table);
  }
  if (!tables.length) throw new Error("No approved business tables");
  const sourceTables = new Set();
  for (const table of tables) {
    const name = landingName(table).toLowerCase();
    if (sourceTables.has(name)) throw new Error("Ambiguous target table name");
    sourceTables.add(name);
    prepareLandingTable(table);
    for (const row of table.rows)
      row.forEach((cell,i) => sqliteValue(cell,table.columns[i].pg_type));
  }

  // BEGIN IMMEDIATE: check emptiness under the same write lock as all DDL,
  // inserts and verification. A failed batch cannot leave partial tables.
  const tx = await db.transaction("write");
  try {
    const existing = await tx.execute("SELECT name FROM sqlite_master WHERE substr(name,1,7) <> 'sqlite_' LIMIT 1");
    if (existing.rows.length) throw new Error("Target is not empty: refusing to modify");
    await tx.execute("CREATE TABLE fbmn_migration_landing (source_table TEXT PRIMARY KEY, row_count INTEGER NOT NULL, source_sha256 TEXT NOT NULL, expected_landing_sha256 TEXT NOT NULL, destination_sha256 TEXT NOT NULL, completed_at TEXT NOT NULL, status TEXT NOT NULL)");
    for (const table of tables) {
      const ddl = prepareLandingTable(table);
      await tx.execute(ddl.create);
      for (let i=0;i<table.rows.length;i+=50) {
        const batch = table.rows.slice(i,i+50).map(row => ({
          sql: ddl.insert, args:row.map((cell,j) => sqliteValue(cell,table.columns[j].pg_type))
        }));
        await tx.batch(batch);
      }
      const count = await tx.execute("SELECT count(*) AS n FROM " + quoteIdentifier(ddl.name));
      if (BigInt(count.rows[0].n) !== BigInt(table.row_count))
        throw new Error("Import count mismatch");
      const parity=await verifyLandingReadback(tx,table,ddl);
      await tx.execute({
        sql:"INSERT INTO fbmn_migration_landing (source_table,row_count,source_sha256,expected_landing_sha256,destination_sha256,completed_at,status) VALUES (?,?,?,?,?,?,?)",
        args:[table.schema + "." + table.name,table.row_count,table.row_sha256,parity.expected,parity.actual,new Date().toISOString(),"landing_only"]
      });
    }
    await tx.commit();
  } catch (error) {
    if (!tx.closed) await tx.rollback().catch(() => {});
    throw error;
  } finally {
    tx.close();
  }
  return { tables: tables.length, rows: tables.reduce((sum,t) => sum+t.row_count,0), auth_tables_excluded, status:"landing_only" };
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
