#!/usr/bin/env node
// Trusted local runner only: decrypt in memory, no plaintext artifact, no
// remote Turso client, and no data values in the result or logs.
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
import {decryptSnapshot} from "./snapshot.mjs";
import {initializeReviewedSchema,loadReviewedBusiness} from "./reviewed-business-import.mjs";
try{
 const path=process.env.FBMN_EXPORT_PATH,passphrase=process.env.FBMN_EXPORT_PASSPHRASE;
 if(!path?.endsWith(".enc.json")||!passphrase)throw Error("missing_rehearsal_configuration");
 const snapshot=decryptSnapshot(await readFile(path,"utf8"),passphrase);
 const db=createClient({url:"file::memory:",intMode:"bigint"});
 try{
   await initializeReviewedSchema(db);
   const result=await loadReviewedBusiness(db,snapshot);
   console.log(JSON.stringify(result));
 }finally{db.close();}
}catch{
 console.error("Reviewed schema rehearsal failed; inspect privately. No remote write performed.");
 process.exitCode=1;
}
