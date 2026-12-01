// DB02-01: explicit libSQL repository; no generic PostgreSQL SQL translation.
import { tursoTargetConfig } from "./target-config.mjs";
const TABLE="fbmn_catalog_private__web_app_download_settings";
const AUDIT="fbmn_catalog_private__web_app_download_settings_audit";
const COLUMNS="popup_enabled,button_enabled,first_delay_ms,cooldown_minutes,title,message,ios_url,android_url,revision";
const READ="SELECT "+COLUMNS+" FROM "+TABLE+" WHERE singleton=1 LIMIT 2";
function asBool(x) {
  if (x===1 || x===1n) return true;
  if (x===0 || x===0n) return false;
  throw Error("invalid_boolean");
}
function int(x) {
  if (typeof x!=="number"&&typeof x!=="bigint") throw Error("invalid_integer");
  const n=Number(x);if(!Number.isSafeInteger(n))throw Error("invalid_integer");return n;
}
function fromRow(r) {
  if (!r)throw Error("config_unavailable");
  return {popupEnabled:asBool(r.popup_enabled),buttonEnabled:asBool(r.button_enabled),
    firstDelayMs:int(r.first_delay_ms),cooldownMinutes:int(r.cooldown_minutes),
    title:r.title,message:r.message,iosUrl:r.ios_url,androidUrl:r.android_url,revision:int(r.revision)};
}
async function read(db) {
  const result=await db.execute(READ);
  if(result.rows.length!==1)throw Error("config_unavailable");
  return fromRow(result.rows[0]);
}
export function createAppDownloadRepository(env,createClient,validateSettings) {
  // Never silently fall back to Neon after a selected Turso write fails.
  const config=tursoTargetConfig(env);
  if(typeof createClient!=="function"||typeof validateSettings!=="function")throw Error("config_unavailable");
  async function withClient(work) {
    const client=createClient(config);
    try{return await work(client);}finally{client.close();}
  }
  function checked(value) {
    if(!validateSettings(value))throw Error("config_unavailable");
    return value;
  }
  return Object.freeze({
    get:()=>withClient(async client=>checked(await read(client))),
    save:({candidate,operation,subject})=>{
      if(!validateSettings(candidate)||!["save","reset"].includes(operation)||
        typeof subject!=="string"||!subject)throw Error("invalid_settings");
      return withClient(async client=>{
        const tx=await client.transaction("write");
        try {
          const before=checked(await read(tx));
          if(before.revision!==candidate.revision)throw Error("revision_conflict");
          const result=await tx.execute({sql:"UPDATE "+TABLE+
            " SET popup_enabled=?,button_enabled=?,first_delay_ms=?,cooldown_minutes=?,title=?,message=?,ios_url=?,android_url=?,revision=revision+1,updated_by=?,updated_at=strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z' WHERE singleton=1 AND revision=? RETURNING "+COLUMNS,
            args:[Number(candidate.popupEnabled),Number(candidate.buttonEnabled),candidate.firstDelayMs,candidate.cooldownMinutes,candidate.title,candidate.message,candidate.iosUrl,candidate.androidUrl,subject,candidate.revision]});
          if(result.rows.length!==1)throw Error("revision_conflict");
          const after=checked(fromRow(result.rows[0]));
          await tx.execute({sql:"INSERT INTO "+AUDIT+"(revision,actor_subject,operation,before_data,after_data) VALUES(?,?,?,?,?)",
            args:[after.revision,subject,operation,JSON.stringify(before),JSON.stringify(after)]});
          await tx.commit();
          return after;
        } catch(error) {
          if(!tx.closed)await tx.rollback().catch(()=>{});
          throw error;
        } finally {tx.close();}
      });
    }
  });
}
