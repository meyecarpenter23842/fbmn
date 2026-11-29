import test from "node:test";
import assert from "node:assert/strict";
import { scanSql } from "../audit-postgres.mjs";
import {
  quoteIdentifier,encodeCell,decodeCell,createSnapshot,validateSnapshot,
  encryptSnapshot,decryptSnapshot
} from "../snapshot.mjs";

test("identifier escaping disallows nul and escapes quotes",()=>{
  assert.equal(quoteIdentifier('fbmn_catalog'),'"fbmn_catalog"');
  assert.equal(quoteIdentifier('a"b'),'"a""b"');
  assert.throws(()=>quoteIdentifier("a\0b"));
});
test("tagged cells roundtrip binary, timestamp, bigint and json",()=>{
  for(const input of [null,Buffer.from([0,1,255]),new Date("2026-11-29T15:00:00Z"),
    123n,["one","two"],{"nested":true}, "0012"]) {
    assert.deepEqual(decodeCell(encodeCell(input)),input);
  }
});
test("encrypted export verifies rows and fails on wrong password, tampering",()=>{
  const secret="this is a strong export password";
  const item=createSnapshot({source:"unit"},[{
    schema:"fbmn_admin",name:"principals",
    columns:[{name:"auth_subject",pg_type:"text"}],
    rows:[[encodeCell("user-1")],[encodeCell("user-2")]]
  }]);
  assert.deepEqual(validateSnapshot(item),{table_count:1,row_count:2});
  const encrypted=encryptSnapshot(item,secret);
  assert.ok(!encrypted.includes("user-1"));
  assert.deepEqual(decryptSnapshot(encrypted,secret),item);
  assert.throws(()=>decryptSnapshot(encrypted,"not the right password"));
  const object=JSON.parse(encrypted);object.ciphertext=object.ciphertext.replace(/^./,x=>x==="A"?"B":"A");
  assert.throws(()=>decryptSnapshot(JSON.stringify(object),secret));
});
test("row checksums and row shape must match",()=>{
  const item=createSnapshot({source:"unit"},[{
    schema:"fbmn_catalog",name:"skus",columns:[{name:"sku"}],
    rows:[[encodeCell("00001")]]
  }]);
  item.tables[0].rows[0][0]=encodeCell("00002");
  assert.throws(()=>validateSnapshot(item),/Checksum/);
  assert.throws(()=>createSnapshot({},[{schema:"fbmn_catalog",name:"skus",columns:[1],rows:[[]]}]),/shape/);
});
test("offline inventory detects unsafe PostgreSQL-only constructs",()=>{
  const sql="CREATE FUNCTION fbmn_admin.grant() RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN PERFORM pg_advisory_xact_lock(22); END $$; CREATE VIEW fbmn_public.v AS SELECT 1;";
  const hits=scanSql(sql);
  assert.ok(hits.procedural_functions>=1);
  assert.ok(hits.security_definer>=1);
  assert.equal(hits.postgres_views,1);
  assert.equal(hits.advisory_locks,1);
});
