// DB05: reviewed public SQLite projections only. This module never accepts SQL
// supplied by a caller and never exposes base tables, Auth or NET pricing.
import {tursoTargetConfig} from "./target-config.mjs";

const QUERIES=Object.freeze({
 categories:"SELECT id,slug,name,product_group,sort_order FROM fbmn_public__v_categories ORDER BY sort_order,id LIMIT 2001",
 products:"SELECT id,category_id,slug,name,description,public_price_mode FROM fbmn_public__v_products ORDER BY slug LIMIT 10001",
 variants:"SELECT product_id,sku,name,paper_size,page_count,paper_weight_gsm,binding,cover_finish,sale_unit,units_per_pack,units_per_carton,retail_price_vnd FROM fbmn_public__v_variants ORDER BY sku LIMIT 10001",
 media:"SELECT product_id,r2_key,alt,position FROM fbmn_public__v_media ORDER BY product_id,position LIMIT 10001",
 articles:"SELECT slug,title,summary,paragraphs,published_at FROM fbmn_public__v_articles ORDER BY published_at DESC LIMIT 501",
 promotions:"SELECT slug,title,summary,detail,ends_at FROM fbmn_public__v_promotions ORDER BY slug LIMIT 201",
 company:"SELECT legal_name,address,phone,email,hours FROM fbmn_public__v_company LIMIT 2",
 p5Skus:"SELECT sku_cong_ty,name,paper_size,product_spec,category_id,category_label,family_id,family_label FROM fbmn_public__v_p5_visible_skus ORDER BY sku_cong_ty LIMIT 10001",
 p5Media:"SELECT sku_cong_ty,asset_id,media_role,sort_order FROM fbmn_public__v_p5_visible_media WHERE (sku_cong_ty,sort_order,asset_id)>(?,?,?) ORDER BY sku_cong_ty,sort_order,asset_id LIMIT 1000",
 p5ImageKey:"SELECT r2_key FROM fbmn_public__v_p5_image_assets WHERE asset_id=? LIMIT 1",
 dealer:"SELECT title,paragraphs,contact_instructions FROM fbmn_public__v_dealer_information LIMIT 2",
 homeLayout:"SELECT category_ids,featured_skus,category_limit,product_limit,section_order,revision FROM fbmn_public__v_web_home_layout LIMIT 2",
 appDownload:"SELECT popup_enabled,button_enabled,first_delay_ms,cooldown_minutes,title,message,ios_url,android_url,revision FROM fbmn_public__v_web_app_download_settings LIMIT 2",
 categoryDisplay:"SELECT category_id,mode FROM fbmn_public__v_web_category_display ORDER BY category_id LIMIT 2001",
 seoSettings:"SELECT kind,slug,mode,title,description,image FROM fbmn_public__v_web_seo_settings ORDER BY kind,slug LIMIT 10001",
 cmsEntries:"SELECT e.id,e.kind,e.slug,e.title,e.summary,e.paragraphs,e.cta_url,e.slot,e.sort_order,e.published_at,e.starts_at,e.ends_at,e.popup_delay_seconds,e.popup_cooldown_minutes,e.popup_max_per_session,e.has_desktop,e.has_mobile,"+
  "(SELECT json_group_array(json_object('slideNo',s.slide_no,'ordinal',s.ordinal,'enabled',s.enabled,'autoplay',s.autoplay,'effect',s.effect,'intervalMs',s.interval_ms,'durationMs',s.duration_ms)) FROM fbmn_public__v_cms_web_banner_slides s WHERE s.id=e.id) AS hero_slides "+
  "FROM fbmn_public__v_cms_web_entries e ORDER BY e.sort_order,e.published_at,e.id LIMIT 501",
 cmsImageKey:"SELECT r2_key FROM fbmn_public__v_cms_web_images WHERE id=? AND device=? LIMIT 1",
 cmsSlideImageKey:"SELECT r2_key FROM fbmn_public__v_cms_web_banner_slide_images WHERE id=? AND device=? AND slide_no=? LIMIT 1",
 catalogueViewerSettings:"SELECT flip_duration_ms,sound_enabled,shadow_opacity,sound_volume FROM fbmn_public__v_catalogue_viewer_settings LIMIT 2",
 catalogueBooks:"SELECT b.id,b.title,b.edition,EXISTS(SELECT 1 FROM fbmn_public__v_catalogue_ready_assets a WHERE a.book_id=b.id AND a.kind='page') AS has_pages,EXISTS(SELECT 1 FROM fbmn_public__v_catalogue_ready_pdfs p WHERE p.book_id=b.id) AS has_pdf,EXISTS(SELECT 1 FROM fbmn_public__v_catalogue_ready_pdfs p WHERE p.book_id=b.id AND p.download_enabled=1) AS pdf_download_enabled FROM fbmn_public__v_catalogue_ready_books b ORDER BY b.updated_at DESC,b.id LIMIT 101",
 catalogueBook:"SELECT b.id,b.title,b.edition,EXISTS(SELECT 1 FROM fbmn_public__v_catalogue_ready_assets a WHERE a.book_id=b.id AND a.kind='page') AS has_pages,EXISTS(SELECT 1 FROM fbmn_public__v_catalogue_ready_pdfs p WHERE p.book_id=b.id) AS has_pdf,EXISTS(SELECT 1 FROM fbmn_public__v_catalogue_ready_pdfs p WHERE p.book_id=b.id AND p.download_enabled=1) AS pdf_download_enabled FROM fbmn_public__v_catalogue_ready_books b WHERE b.id=? LIMIT 1",
 catalogueAssets:"SELECT id,kind,sort_order,width,height FROM fbmn_public__v_catalogue_ready_assets WHERE book_id=? AND kind IN ('page','cover') ORDER BY kind,sort_order,id LIMIT 202",
 catalogueAssetKey:"SELECT r2_key,byte_size FROM fbmn_public__v_catalogue_ready_assets WHERE id=? AND kind IN ('page','cover') LIMIT 1",
 cataloguePdf:"SELECT r2_key,byte_size,mime_type FROM fbmn_public__v_catalogue_ready_pdfs WHERE book_id=? AND (?=0 OR download_enabled=1) LIMIT 1"
});
export const PUBLIC_TURSO_KEYS=Object.freeze(Object.keys(QUERIES));
const LIMITS=Object.freeze({
 categories:2001,products:10001,variants:10001,media:10001,articles:501,promotions:201,company:2,
 p5Skus:10001,p5Media:1000,p5ImageKey:1,dealer:2,homeLayout:2,appDownload:2,
 categoryDisplay:2001,seoSettings:10001,cmsEntries:501,cmsImageKey:1,cmsSlideImageKey:1,
 catalogueViewerSettings:2,catalogueBooks:101,catalogueBook:1,catalogueAssets:202,
 catalogueAssetKey:1,cataloguePdf:1
});
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const BOOLEAN_COLUMNS=new Set(["popup_enabled","button_enabled","has_desktop","has_mobile","sound_enabled",
 "has_pages","has_pdf","pdf_download_enabled"]);
const JSON_ARRAY_COLUMNS=new Set(["paragraphs","category_ids","featured_skus","section_order","hero_slides"]);
function checkedBoolean(value){
 if(value===1||value===1n||value===true)return true;
 if(value===0||value===0n||value===false)return false;
 throw Error("invalid_public_boolean");
}
function checkedJsonArray(value){
 if(typeof value!=="string"||value.length>160000)throw Error("invalid_public_json");
 const parsed=JSON.parse(value);
 if(!Array.isArray(parsed)||parsed.length>2000)throw Error("invalid_public_json");
 return parsed;
}
export function normalizePublicRow(key,row){
 if(!Object.hasOwn(QUERIES,key)||!row||typeof row!=="object")throw Error("invalid_public_row");
 const output={};
 for(const [field,value] of Object.entries(row)){
  if(BOOLEAN_COLUMNS.has(field))output[field]=value===null?null:checkedBoolean(value);
  else if(JSON_ARRAY_COLUMNS.has(field))output[field]=checkedJsonArray(value);
  else if(typeof value==="bigint"){
   const number=Number(value);
   if(!Number.isSafeInteger(number))throw Error("invalid_public_integer");
   output[field]=number;
  }else output[field]=value;
 }
 if(key==="p5Skus"&&output.product_spec!==null){
  const raw=output.product_spec;
  if(typeof raw!=="string"||raw.length>12000)throw Error("invalid_public_product_spec");
  const source=JSON.parse(raw);
  if(!source||typeof source!=="object"||Array.isArray(source))throw Error("invalid_public_product_spec");
  const publicSpec={};
  for(const field of ["short_description","long_description","pages","gsm","cover_type","ruling","unit","units_per_pack"]){
   const value=source[field];
   if(value===undefined)continue;
   if(value!==null&&!["string","number","boolean"].includes(typeof value))throw Error("invalid_public_product_spec");
   if(typeof value==="number"&&(!Number.isFinite(value)||(Number.isInteger(value)&&!Number.isSafeInteger(value))))
    throw Error("invalid_public_product_spec");
   publicSpec[field]=value;
  }
  output.product_spec=publicSpec;
 }
 if(key==="cmsEntries"&&Array.isArray(output.hero_slides)){
  if(output.hero_slides.length>5)throw Error("invalid_public_slides");
  output.hero_slides=output.hero_slides.map(item=>{
   if(!item||typeof item!=="object")throw Error("invalid_public_slides");
   return {...item,enabled:checkedBoolean(item.enabled),autoplay:checkedBoolean(item.autoplay)};
  }).sort((a,b)=>Number(a.ordinal)-Number(b.ordinal));
 }
 return output;
}
function argsFor(key,args){
 if(!Array.isArray(args))throw Error("invalid_public_args");
 if(key==="p5Media"){
  if(args.length===3&&args[0]===""&&args[1]===-1&&args[2]==="")return args;
  if(args.length!==3||typeof args[0]!=="string"||args[0].length>100||
    !Number.isInteger(args[1])||args[1]<0||typeof args[2]!=="string"||!UUID.test(args[2]))
   throw Error("invalid_public_args");
  return args;
 }
 if(["p5ImageKey","catalogueBook","catalogueAssets","catalogueAssetKey"].includes(key)){
  if(args.length!==1||typeof args[0]!=="string"||!UUID.test(args[0]))throw Error("invalid_public_args");
  return args;
 }
 if(key==="cmsImageKey"||key==="cmsSlideImageKey"){
  if(args.length!==(key==="cmsImageKey"?2:3)||typeof args[0]!=="string"||!UUID.test(args[0])||
    !["desktop","mobile"].includes(args[1])||(args.length===3&&(!Number.isInteger(args[2])||args[2]<1||args[2]>5)))
   throw Error("invalid_public_args");
  return args;
 }
 if(key==="cataloguePdf"){
  if(args.length!==2||typeof args[0]!=="string"||!UUID.test(args[0])||typeof args[1]!=="boolean")
   throw Error("invalid_public_args");
  return [args[0],args[1]?1:0];
 }
 if(args.length)throw Error("invalid_public_args");
 return [];
}
export function createPublicReadRepository(env,createClient){
 const config=tursoTargetConfig(env);
 if(typeof createClient!=="function")throw Error("public_read_unavailable");
 return Object.freeze({
  async query(key,args=[]){
   if(!Object.hasOwn(QUERIES,key))throw Error("unapproved_public_query");
   const values=argsFor(key,args);
   const db=createClient(config);
   try{
    const result=await db.execute({sql:QUERIES[key],args:values});
    if(!Array.isArray(result.rows)||result.rows.length>LIMITS[key])throw Error("invalid_public_row_count");
    if(!Array.isArray(result.columns)||new Set(result.columns).size!==result.columns.length)
     throw Error("invalid_public_columns");
    return result.rows.map(row=>normalizePublicRow(key,Object.fromEntries(result.columns.map((column,i)=>[column,row[i]]))));
   }finally{db.close();}
  }
 });
}
