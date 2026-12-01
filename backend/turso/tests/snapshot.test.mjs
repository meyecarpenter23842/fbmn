import test from "node:test";
import assert from "node:assert/strict";
import { scanSql } from "../audit-postgres.mjs";
import {
  quoteIdentifier,encodeCell,decodeCell,createSnapshot,validateSnapshot,
  encryptSnapshot,decryptSnapshot,snapshotPgTypes,encodePgCell,SNAPSHOT_VERSION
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

import { sqliteType,sqliteValue,prepareLandingTable,importLanding,landingChecksum,tursoTargetConfig } from "../import-landing.mjs";

test("SQLite landing data preserves IDs and precise monetary amounts",()=>{
  assert.equal(sqliteType("numeric(12,2)"),"TEXT");
  assert.equal(sqliteValue(encodeCell("000000100.50"),"numeric(12,2)"),"000000100.50");
  assert.equal(sqliteValue(encodeCell(["Tập","Giấy"]),"text[]"),'["Tập","Giấy"]');
  assert.equal(sqliteValue(encodeCell(true),"boolean"),1);
  assert.equal(sqliteValue(encodeCell("9223372036854775807"),"bigint"),9223372036854775807n);
  assert.throws(()=>sqliteValue(encodeCell("9223372036854775808"),"bigint"),/overflow/);
  assert.throws(()=>sqliteType("tsvector"),/Unsupported/);
});
test("SQLite landing uses isolated, schema-qualified table names",()=>{
  const ddl=prepareLandingTable({schema:"fbmn_catalog",name:"skus",
    columns:[{name:"sku_cong_ty",pg_type:"text"},{name:"net_price",pg_type:"numeric(12,2)"}]});
  assert.equal(ddl.name,"fbmn_import__fbmn_catalog__skus");
  assert.match(ddl.create,/CREATE TABLE "fbmn_import__fbmn_catalog__skus"/);
  assert.match(ddl.insert,/VALUES \(\?,\?\)/);
});

test("PostgreSQL DATE and timestamp parsers preserve original text, including microseconds",()=>{
  const parsers=snapshotPgTypes(()=>()=>{throw new Error("lossy default parser used");});
  const date=parsers.getTypeParser(1082,"text")("2026-12-01");
  assert.equal(sqliteValue(encodePgCell(date,1082),"date"),"2026-12-01");
  const timestamp="2026-12-01 00:00:00.123456+00";
  assert.equal(sqliteValue(encodePgCell(parsers.getTypeParser(1184,"text")(timestamp),1184),"timestamp with time zone"),"2026-12-01T00:00:00.123456Z");
  assert.throws(()=>sqliteValue(encodeCell(new Date("2026-11-30T17:00:00Z")),"date"),/DATE must/);
  assert.throws(()=>encodePgCell(new Date("2026-11-30T17:00:00Z"),1082),/Expected raw PostgreSQL DATE/);
  assert.throws(()=>encodePgCell("2026-12-01T00:00:00Z",1082),/Expected raw PostgreSQL DATE/);
  assert.equal(sqliteValue(encodePgCell(parsers.getTypeParser(1700,"text")("12345678901234567890.01"),1700),"numeric"),"12345678901234567890.01");
  const json='{"amount":12345678901234567890123456789,"nested":null}';
  assert.equal(sqliteValue(encodePgCell(parsers.getTypeParser(3802,"text")(json),3802),"jsonb"),json);
  assert.equal(sqliteValue(encodePgCell("null",114),"json"),"null");
  assert.equal(sqliteValue(encodePgCell(null,114),"json"),null);
  assert.equal(snapshotPgTypes((oid,format)=>v=>[oid,format,v]).getTypeParser(23,"text")("7")[0],23);
});

test("timestamps retain six-digit fractions and chronological ordering",()=>{
 const raw=value=>sqliteValue(["json",value],"timestamp with time zone");
 const before=raw("2026-12-01 00:01:00+00");
 const after=raw("2026-12-01 23:00:00.000001+00");
 assert.equal(before,"2026-12-01T00:01:00.000000Z");
 assert.equal(after,"2026-12-01T23:00:00.000001Z");
 assert.ok(before<after);
 assert.equal(raw("2024-02-29 23:59:59.999999+00"),"2024-02-29T23:59:59.999999Z");
 assert.equal(sqliteValue(["json","2026-12-01 01:02:03.4"],"timestamp without time zone"),"2026-12-01T01:02:03.400000Z");
 for(const invalid of ["2023-02-29 00:00:00+00","2026-99-99 00:00:00+00","2026-12-01 25:00:00+00","2026-12-01 00:00:00+07"])
  assert.throws(()=>raw(invalid),/Invalid PostgreSQL timestamp|Unexpected PostgreSQL timestamp timezone/);
 assert.throws(()=>sqliteValue(encodeCell(new Date("2026-12-01T00:00:00Z")),"timestamp with time zone"),/lossless raw/);
});

const exampleTable=(schema,name,values)=>({
  schema,name,columns:[{name:"auth_subject",pg_type:"text"}],
  rows:values.map(value=>[encodeCell(value)])
});

// Transaction double records staged statements separately from committed ones.
// Real libSQL remote transaction behavior is also a release gate.
function transactionDouble({failBatch=false,nonempty=false,corruptReadback=false}={}) {
  const state={opened:0,staged:[],committed:[],rolledBack:false,closed:false};
  let inserted=0;
  let currentRows=[];
  const db={async transaction(mode){
    assert.equal(mode,"write");
    state.opened++;
    return {
      get closed(){return state.closed;},
      async execute(stmt){
        const sql=typeof stmt==="string"?stmt:stmt.sql;
        if(sql.startsWith("SELECT name FROM sqlite_master"))
          return {rows:nonempty?[{name:"existing"}]:[]};
        if(sql.startsWith("SELECT count(*)"))return {rows:[{n:inserted}]};
        if(sql.startsWith("SELECT ") && sql.includes(" ORDER BY ")) {
          const [limit,offset]=stmt.args;
          const rows=currentRows.slice(offset,offset+limit).map(row=>[...row]);
          if(corruptReadback && rows.length)rows[0][0]="corrupt";
          return {rows};
        }
        if(sql.startsWith("CREATE TABLE \"fbmn_import__")){inserted=0;currentRows=[];}
        state.staged.push(stmt);
        return {rows:[]};
      },
      async batch(stmts){
        state.staged.push(...stmts);
        inserted+=stmts.length;
        currentRows.push(...stmts.map(stmt=>stmt.args));
        if(failBatch)throw new Error("simulated interrupted batch");
      },
      async commit(){state.committed.push(...state.staged);state.staged.length=0;state.closed=true;},
      async rollback(){state.staged.length=0;state.rolledBack=true;state.closed=true;},
      close(){state.staged.length=0;state.closed=true;}
    };
  }};
  return {db,state};
}

test("landing excludes Neon Auth entirely and retains RBAC subject IDs",async()=>{
  const data=createSnapshot({},[
    exampleTable("neon_auth","sessions",["synthetic-auth-only"]),
    exampleTable("fbmn_admin","principals",["user-1"]),
    exampleTable("fbmn_catalog","products",["sku-01"])
  ]);
  const {db,state}=transactionDouble();
  assert.deepEqual(await importLanding(db,data),{tables:2,rows:2,auth_tables_excluded:1,status:"landing_only"});
  const written=JSON.stringify(state.committed);
  assert.doesNotMatch(written,/neon_auth|synthetic-auth-only/);
  assert.match(written,/fbmn_admin__principals/);
  assert.match(written,/user-1/);
  assert.equal(data.tables.length,3); // backup remains complete
});

test("landing rejects unknown schema and Auth-only snapshot before any target transaction",async()=>{
  for (const tables of [
    [exampleTable("fbmn_admin","principals",["user-1"]),exampleTable("unexpected","other",["no"])],
    [exampleTable("neon_auth","sessions",["no"])]
  ]){
    const {db,state}=transactionDouble();
    await assert.rejects(importLanding(db,createSnapshot({},tables)),/Unapproved source schema|No approved business tables/);
    assert.equal(state.opened,0);
    assert.deepEqual(state.committed,[]);
  }
});

test("landing rollback removes staged work when a batch fails",async()=>{
  const {db,state}=transactionDouble({failBatch:true});
  await assert.rejects(importLanding(db,createSnapshot({},[
    exampleTable("fbmn_catalog","products",["sku-1"])
  ])),/interrupted batch/);
  assert.equal(state.rolledBack,true);
  assert.equal(state.closed,true);
  assert.deepEqual(state.committed,[]);
  assert.deepEqual(state.staged,[]);
});

test("landing refuses nonempty target inside transaction without changing it",async()=>{
  const {db,state}=transactionDouble({nonempty:true});
  await assert.rejects(importLanding(db,createSnapshot({},[
    exampleTable("fbmn_catalog","products",["sku-1"])
  ])),/Target is not empty/);
  assert.equal(state.rolledBack,true);
  assert.deepEqual(state.committed,[]);
});

test("legacy JSON and JSONB tags fail closed, including JSON null and scalar strings",()=>{
  for (const type of ["json","jsonb"]) {
    for (const cell of [["json",null],["json",9007199254740992],
      ["json",{"amount":9007199254740992}],["json","12345678901234567890"],
      ["timestamp","2026-12-01T00:00:00Z"]]) {
      assert.throws(()=>sqliteValue(cell,type),/JSON requires lossless pg_json/);
    }
    assert.equal(sqliteValue(["null"],type),null);
    assert.equal(sqliteValue(["pg_json","null"],type),"null");
    assert.equal(sqliteValue(["pg_json","12345678901234567890123456789"],type),"12345678901234567890123456789");
    assert.throws(()=>sqliteValue(["pg_json","not-json"],type));
  }
});

test("legacy snapshots remain readable for backup recovery but cannot reach Turso",async()=>{
  const data=createSnapshot({},[{
    schema:"fbmn_catalog",name:"products",columns:[{name:"payload",pg_type:"jsonb"}],
    rows:[[encodeCell(null)]]
  }]);
  assert.equal(data.version,SNAPSHOT_VERSION);
  const legacy={...data,version:1};
  const secret="synthetic legacy archive test key";
  const archive=encryptSnapshot(legacy,secret);
  const restored=decryptSnapshot(archive,secret);
  assert.equal(restored.version,1);
  assert.deepEqual(validateSnapshot(restored),{table_count:1,row_count:1});
  const {db,state}=transactionDouble();
  await assert.rejects(importLanding(db,restored),/Legacy snapshot cannot be imported/);
  assert.equal(state.opened,0);
});

test("lossy JSON in a current snapshot aborts before any target transaction",async()=>{
  const data=createSnapshot({},[
    exampleTable("fbmn_admin","principals",["user-1"]),
    {schema:"fbmn_catalog",name:"products",
      columns:[{name:"payload",pg_type:"jsonb"}],rows:[[encodeCell({amount:9007199254740992})]]}
  ]);
  const {db,state}=transactionDouble();
  await assert.rejects(importLanding(db,data),/JSON requires lossless pg_json/);
  assert.equal(state.opened,0);
  assert.deepEqual(state.committed,[]);
});

test("landing checksum is order-independent, preserves duplicates and typed values",()=>{
  const columns=[{pg_type:"text"},{pg_type:"bigint"},{pg_type:"jsonb"},{pg_type:"bytea"}];
  const a=["001",9223372036854775807n,"null",Buffer.from([0,255])];
  const b=["001",9223372036854775806n,null,new Uint8Array([0,255])];
  assert.equal(landingChecksum(columns,[a,b]),landingChecksum(columns,[b,a]));
  assert.notEqual(landingChecksum(columns,[a,b]),landingChecksum(columns,[a,a]));
  assert.notEqual(landingChecksum(columns,[a]),landingChecksum(columns,[a,a]));
  assert.notEqual(landingChecksum(columns,[a]),landingChecksum(columns,[["1",a[1],a[2],a[3]]]));
  assert.throws(()=>landingChecksum(columns,[["001",9007199254740992,"null",a[3]]]),/Invalid target integer/);
});
test("destination corruption with identical row count rolls back entire import",async()=>{
  const {db,state}=transactionDouble({corruptReadback:true});
  await assert.rejects(importLanding(db,createSnapshot({},[
    exampleTable("fbmn_catalog","products",["sku-001"])
  ])),/destination checksum mismatch/);
  assert.equal(state.rolledBack,true);
  assert.deepEqual(state.committed,[]);
});
test("landing readback is paginated and manifest records destination checksum",async()=>{
  const {db,state}=transactionDouble();
  const rows=Array.from({length:123},(_,i)=>"sku-"+i);
  await importLanding(db,createSnapshot({},[exampleTable("fbmn_catalog","products",rows)]));
  const manifest=state.committed.find(x=>x?.sql?.startsWith("INSERT INTO fbmn_migration_landing"));
  assert.equal(manifest.args[1],123);
  assert.equal(manifest.args[3],manifest.args[4]);
  assert.match(manifest.args[4],/^[a-f0-9]{64}$/);
});
test("Turso preflight accepts only configured FBMN libsql target and secret token",()=>{
  const valid={TURSO_DATABASE_URL:"libsql://fbmn-production-example.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
  assert.equal(tursoTargetConfig(valid).url,valid.TURSO_DATABASE_URL);
  for (const url of ["file:local.db","https://fbmn-production-example.turso.io",
    "libsql://other-example.turso.io","libsql://fbmn-production-example.turso.io?token=x"])
    assert.throws(()=>tursoTargetConfig({...valid,TURSO_DATABASE_URL:url}),/unexpected_turso_target/);
  assert.throws(()=>tursoTargetConfig({...valid,TURSO_AUTH_TOKEN:""}),/missing_turso_configuration/);
});
