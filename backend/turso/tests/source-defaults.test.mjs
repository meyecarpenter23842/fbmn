import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
test("app-download singleton default preserves PostgreSQL production default true",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 await db.executeMultiple(await readFile(new URL("../migrations/001-app-download.sql",import.meta.url),"utf8"));
 await db.execute("INSERT INTO fbmn_catalog_private__web_app_download_settings DEFAULT VALUES");
 const row=(await db.execute("SELECT singleton,popup_enabled,button_enabled FROM fbmn_catalog_private__web_app_download_settings")).rows[0];
 assert.equal(row.singleton,1n);assert.equal(row.popup_enabled,1n);assert.equal(row.button_enabled,1n);
 await assert.rejects(db.execute("INSERT INTO fbmn_catalog_private__web_app_download_settings DEFAULT VALUES"));
});
