#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decryptSnapshot, validateSnapshot } from "./snapshot.mjs";

export async function verifyEncryptedFile(path, passphrase) {
  if (!path?.endsWith(".enc.json") || !passphrase)
    throw new Error("missing_snapshot_or_passphrase");
  const contents = await readFile(path,"utf8");
  const snapshot = decryptSnapshot(contents,passphrase);
  const summary = validateSnapshot(snapshot);
  return {
    ok: true, ...summary,
    schema_objects: snapshot.metadata?.objects?.length ?? 0,
    constraints: snapshot.metadata?.constraints?.length ?? 0,
    indexes: snapshot.metadata?.indexes?.length ?? 0,
    note: "Verified encrypted export; not a Turso import or cutover approval."
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyEncryptedFile(process.argv[2],process.env.FBMN_EXPORT_PASSPHRASE)
    .then(summary=>console.log(JSON.stringify(summary,null,2)))
    .catch(()=>{ console.error("Snapshot missing, invalid, or passphrase incorrect"); process.exitCode=1; });
}
