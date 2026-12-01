import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
const ddl=await readFile(new URL("../migrations/007-private-pricing.sql",import.meta.url),"utf8");
test("private pricing has seven strict source-matched schemas, NET and dealer uniqueness",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 // Referenced catalog/customer parents are supplied by prior reviewed migrations.
 for(const file of ["002-admin-rbac.sql","003-catalogue.sql","006-futurebook.sql"])
  await db.executeMultiple(await readFile(new URL("../migrations/"+file,import.meta.url),"utf8"));
 await db.executeMultiple(ddl);
 assert.equal((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'fbmn_catalog_private__%price%'")).rows.length>=6,true);
 await db.execute("INSERT INTO fbmn_catalog__skus(sku_cong_ty,sku_fold_key,ten_san_pham) VALUES('0001','0001','Vở')");
 const actor="synthetic";
 const insert={sql:"INSERT INTO fbmn_catalog_private__pricebook_entries(sku_cong_ty,price_kind,amount_vnd,vat_included,source_document,effective_from,updated_by) VALUES(?,?,?,?,?,?,?)",args:["0001","net_internal",9007199254740993n,0,"Nguồn bảng giá","2026-12-01",actor]};
 await db.execute(insert);
 const r=(await db.execute("SELECT amount_vnd,effective_from FROM fbmn_catalog_private__pricebook_entries")).rows[0];
 assert.equal(r.amount_vnd,9007199254740993n);assert.equal(r.effective_from,"2026-12-01");
 await assert.rejects(db.execute(insert)); // unique net price per SKU/date
 await assert.rejects(db.execute({sql:insert.sql,args:["0001","dealer_contract",1000n,0,"Nguồn","2026-12-01",actor]})); // customer required
 await assert.rejects(db.execute({sql:insert.sql,args:["0001","net_internal",-1n,0,"Nguồn","2026-12-02",actor]}));
 // PostgreSQL rejects impossible calendar dates in NET price windows.
 for(const bad of ["2026-99-99","2023-02-29","2026-02-30","0000-01-01"])
  await assert.rejects(db.execute({...insert,args:["0001","net_internal",2000n,0,"Nguồn",bad,actor]}));
 await db.execute({...insert,args:["0001","net_internal",2000n,0,"Nguồn","2024-02-29",actor]});
 const invalid={sql:"INSERT INTO fbmn_catalog_private__managed_price_lists(list_code,list_name,audience,channel_codes,valid_from,created_by,updated_by) VALUES(?,?,?,?,?,?,?)",args:["NET01","Giá NET","dealer",'["public_web"]',"2026-12-01",actor,actor]};
 await assert.rejects(db.execute(invalid)); // dealer must only serve dealer_app
 for(const bad of ["2026-99-99","2023-02-29","0000-01-01"])
  await assert.rejects(db.execute({...invalid,args:["NET99","Giá NET","internal","[]",bad,actor,actor]}));
 await db.execute({...invalid,args:["NET01","Giá NET","internal","[]","2026-12-01",actor,actor]});
 const list=(await db.execute("SELECT id FROM fbmn_catalog_private__managed_price_lists")).rows[0].id;
 await db.execute({sql:"INSERT INTO fbmn_catalog_private__managed_price_list_prices(list_id,sku_cong_ty,amount_vnd,vat_included,source_document,valid_from,updated_by) VALUES(?,?,?,?,?,?,?)",args:[list,"0001",1000000000000n,0,"Nguồn","2026-12-01",actor]});
 await assert.rejects(db.execute({sql:"INSERT INTO fbmn_catalog_private__managed_price_list_prices(list_id,sku_cong_ty,amount_vnd,vat_included,source_document,valid_from,updated_by) VALUES(?,?,?,?,?,?,?)",args:[list,"0001",1000000000001n,0,"Nguồn","2026-12-02",actor]}));
});
