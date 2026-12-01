// DB05 Website Owner settings. All reads/writes are fixed, revision checked,
// atomic with audit, and eligibility is derived from actually published SKUs.
import {tursoTargetConfig} from "./target-config.mjs";
import {eligibleHomeLayout,validateHomeLayout,DEFAULT_HOME_LAYOUT} from "../admin-api/home-layout-service.mjs";

const LAYOUT="fbmn_catalog_private__web_home_layout";
const LAYOUT_AUDIT="fbmn_catalog_private__web_home_layout_audit";
const DISPLAY="fbmn_catalog_private__web_category_display";
const DISPLAY_AUDIT="fbmn_catalog_private__web_category_display_audit";
const SELECT_LAYOUT="SELECT category_ids,featured_skus,category_limit,product_limit,section_order,revision FROM "+LAYOUT+" WHERE singleton=1";
const ELIGIBLE=" FROM fbmn_catalog__skus s JOIN fbmn_catalog__publications p ON p.sku_cong_ty=s.sku_cong_ty "+
 "LEFT JOIN fbmn_catalog__categories c ON c.id=s.category_id "+
 "WHERE p.channel_code='public_web' AND p.state='published' AND p.published_at IS NOT NULL ORDER BY s.sku_cong_ty LIMIT 10001";
const HOME_SKUS="SELECT s.sku_cong_ty AS sku,COALESCE(NULLIF(trim(s.ten_san_pham),''),NULLIF(trim(s.ten_goc_xnt),''),s.sku_cong_ty) AS name,"+
 "s.category_id,c.category_label,s.family_id"+ELIGIBLE;
const CATEGORY_SKUS="SELECT s.category_id,c.category_label"+ELIGIBLE;
const stmt=(sql,args=[])=>({sql,args});
const validSubject=x=>typeof x==="string"&&x.length>0&&x.length<=200&&!x.includes("\0");
const CATEGORY=/^p5-(?:[0-9a-f-]{36}|uncategorized)$/;
const parseArray=(raw,max)=>{
 if(typeof raw!=="string"||raw.length>20000)throw Error("invalid_layout");
 const v=JSON.parse(raw);
 if(!Array.isArray(v)||v.length>max)throw Error("invalid_layout");
 return v;
};
const fromLayout=row=>{
 if(!row)throw Error("layout_missing");
 const v={categoryIds:parseArray(row.category_ids,6),featuredSkus:parseArray(row.featured_skus,12),
  categoryLimit:Number(row.category_limit),productLimit:Number(row.product_limit),
  sectionOrder:parseArray(row.section_order,2),revision:Number(row.revision)};
 if(!Number.isSafeInteger(v.revision)||v.revision<1)throw Error("layout_missing");
 return v;
};
const fromDisplay=row=>{
 const r=Number(row?.revision);
 if(!Number.isSafeInteger(r)||r<1)throw Error("invalid_display");
 return {categoryId:String(row.category_id),mode:String(row.mode),revision:r};
};
function availableCategories(source){
 if(source.length>10000)throw Error("too_many_skus");
 const categories=new Map();
 for(const row of source){
  const id=row.category_id?"p5-"+String(row.category_id):"p5-uncategorized";
  if(!CATEGORY.test(id))throw Error("invalid_public_category");
  const current=categories.get(id);
  if(current)current.skuCount++;
  else categories.set(id,{categoryId:id,name:String(row.category_label||"Chưa phân loại"),skuCount:1});
 }
 return [...categories.values()];
}
export function createWebsiteSettingsRepositories(env,createClient){
 const config=tursoTargetConfig(env);
 if(typeof createClient!=="function")throw Error("website_settings_unavailable");
 async function run(mode,fn){
  const db=createClient(config);let tx;
  try{
   tx=await db.transaction(mode);
   const result=await fn(tx);
   await tx.commit();
   return result;
  }catch(error){if(tx&&!tx.closed)await tx.rollback().catch(()=>{});throw error;}
  finally{try{tx?.close();}finally{db.close();}}
 }
 const rows=async(tx,sql,args=[])=> (await tx.execute(stmt(sql,args))).rows;
 const layout={
  get:()=>run("read",async tx=>{
   const home=await rows(tx,SELECT_LAYOUT);
   const skus=await rows(tx,HOME_SKUS);
   if(skus.length>10000)throw Error("too_many_skus");
   return {layout:fromLayout(home[0]),available:eligibleHomeLayout(skus)};
  }),
  save:(input,subject)=>run("write",async tx=>{
   if(!validSubject(subject)||!input||!["save","reset"].includes(input.operation)||
     !Number.isSafeInteger(input.revision)||input.revision<1)throw Error("invalid_layout");
   const old=fromLayout((await rows(tx,SELECT_LAYOUT))[0]);
   if(old.revision!==input.revision)throw Error("revision_conflict");
   const selected=input.operation==="reset"?{...DEFAULT_HOME_LAYOUT,revision:input.revision}:input;
   const skus=await rows(tx,HOME_SKUS);
   if(!validateHomeLayout(selected,eligibleHomeLayout(skus)))throw Error("invalid_layout");
   const updated=await rows(tx,"UPDATE "+LAYOUT+
    " SET category_ids=?,featured_skus=?,category_limit=?,product_limit=?,section_order=?,"+
    "revision=revision+1,updated_by=?,updated_at=strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'"+
    " WHERE singleton=1 AND revision=? RETURNING category_ids,featured_skus,category_limit,product_limit,section_order,revision",
    [JSON.stringify(selected.categoryIds),JSON.stringify(selected.featuredSkus),selected.categoryLimit,
     selected.productLimit,JSON.stringify(selected.sectionOrder),subject,input.revision]);
   if(updated.length!==1)throw Error("revision_conflict");
   const next=fromLayout(updated[0]);
   await tx.execute(stmt("INSERT INTO "+LAYOUT_AUDIT+
    "(revision,actor_subject,operation,before_data,after_data) VALUES(?,?,?,?,?)",
    [next.revision,subject,input.operation,JSON.stringify(old),JSON.stringify(next)]));
   return next;
  })
 };
 const display={
  get:()=>run("read",async tx=>{
   const all=await rows(tx,"SELECT category_id,mode,revision FROM "+DISPLAY+" ORDER BY category_id LIMIT 2001");
   const skus=await rows(tx,CATEGORY_SKUS);
   if(all.length>2000)throw Error("too_many_categories");
   const byId=new Map(all.map(x=>[String(x.category_id),x]));
   return availableCategories(skus).map(category=>{
    const row=byId.get(category.categoryId);
    return {...category,mode:row?.mode==="sku"?"sku":"family",revision:row?fromDisplay(row).revision:0};
   });
  }),
  save:(input,subject)=>run("write",async tx=>{
   if(!validSubject(subject)||!input||input.operation!=="save"||
     typeof input.categoryId!=="string"||!CATEGORY.test(input.categoryId)||
     !["family","sku"].includes(input.mode)||!Number.isSafeInteger(input.revision)||
     input.revision<0)throw Error("invalid_display");
   const published=availableCategories(await rows(tx,CATEGORY_SKUS));
   if(!published.some(c=>c.categoryId===input.categoryId))throw Error("invalid_display");
   const previous=(await rows(tx,"SELECT category_id,mode,revision FROM "+DISPLAY+
    " WHERE category_id=?",[input.categoryId]))[0];
   const before=previous?fromDisplay(previous):{categoryId:input.categoryId,mode:"family",revision:0};
   if(before.revision!==input.revision)throw Error("revision_conflict");
   const changed=previous?
    await rows(tx,"UPDATE "+DISPLAY+" SET mode=?,revision=revision+1,updated_by=?,"+
     "updated_at=strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z' WHERE category_id=? AND revision=?"+
     " RETURNING category_id,mode,revision",[input.mode,subject,input.categoryId,input.revision]):
    await rows(tx,"INSERT INTO "+DISPLAY+"(category_id,mode,updated_by) VALUES(?,?,?) RETURNING category_id,mode,revision",
     [input.categoryId,input.mode,subject]);
   if(changed.length!==1)throw Error("revision_conflict");
   const next=fromDisplay(changed[0]);
   await tx.execute(stmt("INSERT INTO "+DISPLAY_AUDIT+
    "(category_id,revision,actor_subject,before_data,after_data) VALUES(?,?,?,?,?)",
    [next.categoryId,next.revision,subject,JSON.stringify(before),JSON.stringify(next)]));
   return next;
  })
 };
 return Object.freeze({layout:Object.freeze(layout),display:Object.freeze(display)});
}
