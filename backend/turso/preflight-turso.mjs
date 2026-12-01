#!/usr/bin/env node
// Read-only: no tables, secrets, source data or connection strings are printed.
import { createClient } from "@libsql/client";
import { tursoTargetConfig } from "./import-landing.mjs";

async function main() {
  const config=tursoTargetConfig();
  const db=createClient({...config,intMode:"bigint"});
  try {
    const ping=await db.execute("SELECT 1 AS ok");
    if (BigInt(ping.rows[0].ok)!==1n) throw new Error("unexpected_probe");
    const result=await db.execute("SELECT count(*) AS n FROM sqlite_master WHERE substr(name,1,7) <> 'sqlite_'");
    const objects=Number(result.rows[0].n);
    console.log(JSON.stringify({status:"connected_read_only",objects,empty:objects===0}));
  } finally { db.close(); }
}
main().catch(()=>{
  console.error("Turso read-only preflight failed; verify server-side secrets privately");
  process.exitCode=1;
});
