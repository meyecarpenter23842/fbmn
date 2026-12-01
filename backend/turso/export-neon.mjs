#!/usr/bin/env node
/**
 * Owner-authorized read-only Neon snapshot. No schema/data writes.
 * Output is AES-256-GCM encrypted; never commit the output or passphrase.
 */
import { Client } from "pg";
import { verifyProductionSource, writeExclusiveArchive } from "./backup-guards.mjs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encryptSnapshot, validateSnapshot } from "./snapshot.mjs";
import { exportNeon } from "./export-neon-core.mjs";
import {canonicalFreezeInstant} from "./freeze-provenance.mjs";
export { exportNeon } from "./export-neon-core.mjs";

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
  const final=process.env.FBMN_FINAL_FROZEN_EXPORT;
  if(final!==undefined&&final!=="true"&&final!=="false")throw Error("invalid_final_export_flag");
  if(final==="true"&&process.env.FBMN_SOURCE_WRITES_FROZEN!=="true")
    throw Error("source_writes_must_be_frozen_before_export");
  if(final!=="true"&&(process.env.FBMN_SOURCE_FROZEN_AT||process.env.FBMN_SOURCE_WRITES_FROZEN==="true"))
    throw Error("freeze_requires_final_export");
  const sourceFreezeAt=final==="true"?canonicalFreezeInstant(process.env.FBMN_SOURCE_FROZEN_AT):null;
  return { connectionString, passphrase, outputPath, apiKey,sourceFreezeAt };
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
    const snapshot = await exportNeon(client,source,{sourceFreezeAt:cfg.sourceFreezeAt});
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
