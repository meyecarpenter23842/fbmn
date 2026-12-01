import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
const ddl=await readFile(new URL("../migrations/011-public-views.sql",import.meta.url),"utf8");
test("23 fixed SQLite public projections never publish unverifed records or private price",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 for(const file of ["001-app-download.sql","002-admin-rbac.sql","003-catalogue.sql","004-web-settings.sql","005-public-content.sql","006-futurebook.sql","007-private-pricing.sql","008-contact-chatbot.sql","009-cms-catalogue.sql","010-ceo-chat.sql"])
  await db.executeMultiple(await readFile(new URL("../migrations/"+file,import.meta.url),"utf8"));
 await db.executeMultiple(ddl);
 assert.equal((await db.execute("SELECT count(*) n FROM sqlite_master WHERE type='view' AND name LIKE 'fbmn_public__v_%'")).rows[0].n,23n);
 const timestamp="2026-01-01T00:00:00Z";
 await db.execute({sql:"INSERT INTO fbmn_public__categories(id,slug,name,product_group) VALUES(?,?,?,?)",args:["category-1","category-1","Tập vở","school_notebook"]});
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_public__v_categories")).rows[0].n,0n);
 await db.execute({sql:"UPDATE fbmn_public__categories SET verified_at=?,approved_at=?,published_at=? WHERE id=?",args:[timestamp,timestamp,timestamp,"category-1"]});
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_public__v_categories")).rows[0].n,1n);
 await db.execute({sql:"INSERT INTO fbmn_public__products(id,category_id,slug,name,description,public_price_mode,verified_at,approved_at,published_at) VALUES(?,?,?,?,?,?,?,?,?)",args:["product-1","category-1","product-1","Vở 96 trang","Mô tả","retail",timestamp,timestamp,timestamp]});
 await db.execute({sql:"INSERT INTO fbmn_public__variants(id,product_id,sku,name,retail_price_vnd,retail_price_valid_from,verified_at,approved_at,published_at) VALUES(?,?,?,?,?,?,?,?,?)",args:["variant-1","product-1","001234","Vở",20000,"2026-01-01",timestamp,timestamp,timestamp]});
 assert.equal((await db.execute("SELECT retail_price_vnd FROM fbmn_public__v_variants")).rows[0].retail_price_vnd,null);
 await db.execute({sql:"UPDATE fbmn_public__variants SET retail_price_verified_at=?,retail_price_approved_at=? WHERE id='variant-1'",args:[timestamp,timestamp]});
 assert.equal((await db.execute("SELECT retail_price_vnd FROM fbmn_public__v_variants")).rows[0].retail_price_vnd,20000n);
 await db.execute("UPDATE fbmn_public__products SET withdrawn_at='2026-02-01T00:00:00Z' WHERE id='product-1'");
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_public__v_products")).rows[0].n,0n);
 await db.execute("UPDATE fbmn_public__products SET withdrawn_at=NULL WHERE id='product-1'");
 const book="12345678-1234-4123-8123-123456789abc",pdf="12345678-1234-4123-8123-123456789abd";
 await db.execute({sql:"INSERT INTO fbmn_catalog_private__website_catalogue_books(id,title,state,created_by,updated_by) VALUES(?,?,?,?,?)",args:[book,"Futurebook","ready","owner","owner"]});
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_public__v_catalogue_ready_books")).rows[0].n,0n);
 await db.execute({sql:"INSERT INTO fbmn_catalog_private__website_catalogue_pdfs(book_id,r2_key,byte_size,file_sha256,visible,uploaded_by) VALUES(?,?,?,?,?,?)",args:[book,"books/"+book+"/pdf/"+pdf+".pdf",1024,"a".repeat(64),1,"owner"]});
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_public__v_catalogue_ready_books")).rows[0].n,1n);
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_public__v_catalogue_ready_pdfs")).rows[0].n,1n);
});

const viewContract=JSON.parse(await readFile(new URL("../public-view-inventory.json",import.meta.url),"utf8"));
test("every one of 23 public views compiles with the exact live PostgreSQL column order",async t=>{
 const db=createClient({url:"file::memory:",intMode:"bigint"});t.after(()=>db.close());
 for(const file of ["001-app-download.sql","002-admin-rbac.sql","003-catalogue.sql","004-web-settings.sql","005-public-content.sql","006-futurebook.sql","007-private-pricing.sql","008-contact-chatbot.sql","009-cms-catalogue.sql","010-ceo-chat.sql"])
  await db.executeMultiple(await readFile(new URL("../migrations/"+file,import.meta.url),"utf8"));
 await db.executeMultiple(ddl);
 const views=Object.entries(viewContract.views);
 assert.equal(views.length,23);
 for(const [view,columns] of views){
   assert.match(view,/^v_[a-z0-9_]+$/);
   const result=await db.execute("SELECT * FROM fbmn_public__"+view+" LIMIT 0");
   assert.deepEqual(result.columns,columns.map(c=>c.name),view);
 }
});

test("public approval, publication and withdrawal boundaries preserve microseconds",async t=>{
 const clockFloor="(strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')";
 const clockCeil="(strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')";
 // All 25 business-time predicates use monotonic canonical UTC TEXT, not
 // SQLite julianday() (whose 1ms float rounding could expose content early).
 assert.doesNotMatch(ddl,/julianday\s*\(/);
 assert.equal(ddl.split(clockFloor).length-1,14);
 assert.equal(ddl.split(clockCeil).length-1,11);
 const floor="2026-12-01T00:00:00.123000Z";
 const within="2026-12-01T00:00:00.123456Z";
 const ceil="2026-12-01T00:00:00.124000Z";
 const fixedClockViews=ddl.replaceAll(clockFloor,"'"+floor+"'").replaceAll(clockCeil,"'"+ceil+"'");
 const db=createClient({url:"file::memory:",intMode:"bigint"});
 t.after(()=>db.close());
 for(const file of ["001-app-download.sql","002-admin-rbac.sql","003-catalogue.sql",
   "004-web-settings.sql","005-public-content.sql","006-futurebook.sql",
   "007-private-pricing.sql","008-contact-chatbot.sql","009-cms-catalogue.sql","010-ceo-chat.sql"])
  await db.executeMultiple(await readFile(new URL("../migrations/"+file,import.meta.url),"utf8"));
 await db.executeMultiple(fixedClockViews);
 await db.execute({sql:"INSERT INTO fbmn_public__categories(id,slug,name,product_group,verified_at,approved_at,published_at) VALUES(?,?,?,?,?,?,?)",
  args:["category-1","category-1","Tập vở","school_notebook",floor,floor,within]});
 const count=async()=>Number((await db.execute("SELECT count(*) AS n FROM fbmn_public__v_categories")).rows[0].n);
 assert.equal(await count(),0); // 456 microseconds after clock floor is NOT public
 await db.execute({sql:"UPDATE fbmn_public__categories SET published_at=? WHERE id='category-1'",args:[floor]});
 assert.equal(await count(),1);
 await db.execute({sql:"UPDATE fbmn_public__categories SET withdrawn_at=? WHERE id='category-1'",args:[within]});
 assert.equal(await count(),0); // fail closed on withdrawal within same millisecond
 await db.execute({sql:"UPDATE fbmn_public__categories SET withdrawn_at=? WHERE id='category-1'",args:[ceil]});
 assert.equal(await count(),1); // cutoff at the next millisecond
 await db.execute({sql:"INSERT INTO fbmn_public__products(id,category_id,slug,name,description,public_price_mode,verified_at,approved_at,published_at) VALUES(?,?,?,?,?,?,?,?,?)",
  args:["product-1","category-1","product-1","Tập","Mô tả","retail",floor,floor,floor]});
 await db.execute({sql:"INSERT INTO fbmn_public__variants(id,product_id,sku,name,retail_price_vnd,retail_price_valid_from,retail_price_verified_at,retail_price_approved_at,verified_at,approved_at,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  args:["variant-1","product-1","000001","Tập",20000,"2000-01-01",floor,within,floor,floor,floor]});
 const price=async()=>(await db.execute("SELECT retail_price_vnd FROM fbmn_public__v_variants")).rows[0].retail_price_vnd;
 assert.equal(await price(),null); // price approval at +456us is still hidden
 await db.execute({sql:"UPDATE fbmn_public__variants SET retail_price_approved_at=? WHERE id='variant-1'",args:[floor]});
 assert.equal(await price(),20000n);
});
