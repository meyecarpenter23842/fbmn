import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const inv=JSON.parse(readFileSync(new URL("../backend/turso/business-inventory.json",import.meta.url),"utf8"));
test("DB02 reviewed production inventory covers exactly 84 business tables and no Auth tables",()=>{
 const counts={};const ids=new Set();
 for(const t of inv.tables){const id=t.schema+"."+t.name;assert.ok(!ids.has(id));ids.add(id);counts[t.schema]=(counts[t.schema]||0)+1;assert.ok(t.columns.length);assert.ok(Array.isArray(t.constraints));assert.ok(Array.isArray(t.indexes));}
 assert.deepEqual(counts,{fbmn_admin:8,fbmn_catalog:9,fbmn_catalog_private:46,fbmn_public:8,futurebook:13});
 assert.equal(inv.tables.length,84);assert.ok(ids.has("fbmn_catalog_private.web_app_download_settings"));assert.ok(ids.has("fbmn_catalog_private.web_app_download_settings_audit"));
});
