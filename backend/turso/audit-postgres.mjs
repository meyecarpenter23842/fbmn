#!/usr/bin/env node
/**
 * Read-only, offline inventory of PostgreSQL-only constructs in FBMN migrations.
 * Does not access either database or execute SQL.
 */
import { readdir, readFile } from "node:fs/promises";
import { join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const BLOCKERS = Object.freeze({
  procedural_functions: /\b(?:LANGUAGE\s+plpgsql|CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION)\b/gi,
  security_definer: /\bSECURITY\s+DEFINER\b/gi,
  postgres_views: /\bCREATE\s+(?:OR\s+REPLACE\s+)?VIEW\b/gi,
  postgres_types: /\bCREATE\s+TYPE\b|\b(?:jsonb|timestamptz|uuid|bytea|inet)\b|\btext\s*\[\s*\]/gi,
  postgres_casts: /::\s*(?:uuid|text|integer|bigint|jsonb|timestamptz|boolean|numeric|date|text\[\])/gi,
  advisory_locks: /\bpg_advisory_(?:xact_)?lock\b/gi,
  row_security: /\b(?:CREATE\s+POLICY|ENABLE\s+ROW\s+LEVEL\s+SECURITY)\b/gi,
  schema_namespaces: /\b(?:CREATE\s+SCHEMA|GRANT\s+USAGE\s+ON\s+SCHEMA)\b/gi,
  managed_auth: /\bneon_auth\b/gi,
  permission_grants: /\b(?:GRANT|REVOKE)\b/gi
});

export function scanSql(content) {
  if (typeof content !== "string") throw new TypeError("SQL text required");
  const findings = {};
  for (const [name, pattern] of Object.entries(BLOCKERS)) {
    const matches = content.match(pattern);
    if (matches?.length) findings[name] = matches.length;
  }
  return findings;
}

export async function listMigrations(dir) {
  const files = await readdir(dir);
  return files.filter(f => f.endsWith(".up.sql")).sort();
}

export async function inventory(repoRoot) {
  const dir = resolve(repoRoot, "backend/neon/migrations");
  const files = await listMigrations(dir);
  if (!files.length) throw new Error("No PostgreSQL migrations found; wrong repo?");
  const totals = {};
  const entries = [];
  for (const name of files) {
    const sql = await readFile(join(dir, name), "utf8");
    const findings = scanSql(sql);
    for (const [feature, count] of Object.entries(findings))
      totals[feature] = (totals[feature] || 0) + count;
    entries.push({ path: relative(repoRoot, join(dir, name)).replaceAll("\\", "/"), blockers: findings });
  }
  return {
    migration_files: files.length,
    blocker_occurrences: totals,
    affected_migrations: entries.filter(e => Object.keys(e.blockers).length),
    cutover_ready: false,
    note: "Static inventory only; requires runtime SQL, role, Auth and data parity review."
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  inventory(root).then(report => {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  }).catch(error => {
    process.stderr.write("Postgres migration inventory failed: " + error.message + "\n");
    process.exitCode = 1;
  });
}
