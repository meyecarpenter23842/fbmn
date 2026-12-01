// DB05: explicit SEO queries; no generic PostgreSQL translation.
import {tursoTargetConfig} from "./target-config.mjs";
import {parseSeoSetting} from "../admin-api/seo-service.mjs";
const TABLE="fbmn_catalog_private__web_seo_settings";
const AUDIT="fbmn_catalog_private__web_seo_settings_audit";
const COLS="kind,slug,mode,seo_title,meta_description,og_image_path,revision,updated_by,updated_at";
function record(row){
 if(!row)throw Error("seo_unavailable");
 const revision=Number(row.revision);
 if(!Number.isSafeInteger(revision)||revision<1||revision>2147483647)throw Error("seo_unavailable");
 return {kind:row.kind,slug:row.slug,mode:row.mode,seo_title:row.seo_title,
  meta_description:row.meta_description,og_image_path:row.og_image_path,
  revision,updated_by:row.updated_by,updated_at:new Date(row.updated_at).toISOString()};
}
function publicRow(row){
 return {kind:row.kind,slug:row.slug,mode:row.mode,title:row.title,
  description:row.description,image:row.image};
}
export function createSeoRepository(env,createClient){
 const config=tursoTargetConfig(env);
 if(typeof createClient!=="function")throw Error("seo_unavailable");
 async function withClient(work){
  const client=createClient(config);
  try{return await work(client);}finally{client.close();}
 }
 return Object.freeze({
  list(page){
   if(!Number.isInteger(page)||page<1||page>50)throw Error("invalid_page");
   return withClient(async c=>{
    const result=await c.execute({sql:"SELECT "+COLS+" FROM "+TABLE+" ORDER BY kind,slug LIMIT 201 OFFSET ?",args:[200*(page-1)]});
    return {items:result.rows.slice(0,200).map(r=>{
     const v=record(r);return {kind:v.kind,slug:v.slug,mode:v.mode,title:v.seo_title,
      description:v.meta_description,ogImagePath:v.og_image_path,revision:v.revision,updated_at:v.updated_at};
    }),page,hasMore:result.rows.length>200};
   });
  },
  save(candidate,subject){
   const v=parseSeoSetting({...candidate,operation:"save",ogImagePath:candidate?.image});
   if(!v||typeof subject!=="string"||!subject)throw Error("invalid_seo_setting");
   return withClient(async client=>{
    const tx=await client.transaction("write");
    try{
     const previous=await tx.execute({sql:"SELECT "+COLS+" FROM "+TABLE+" WHERE kind=? AND slug=?",args:[v.kind,v.slug]});
     const old=previous.rows.length?record(previous.rows[0]):null;
     if((old?.revision??0)!==v.revision)throw Error("revision_conflict");
     const result=old?await tx.execute({sql:"UPDATE "+TABLE+" SET mode=?,seo_title=?,meta_description=?,og_image_path=?,revision=revision+1,updated_by=?,updated_at=strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z' WHERE kind=? AND slug=? AND revision=? RETURNING "+COLS,args:[v.mode,v.title,v.description,v.image,subject,v.kind,v.slug,v.revision]}):
      await tx.execute({sql:"INSERT INTO "+TABLE+"(kind,slug,mode,seo_title,meta_description,og_image_path,updated_by) VALUES(?,?,?,?,?,?,?) RETURNING "+COLS,args:[v.kind,v.slug,v.mode,v.title,v.description,v.image,subject]});
     if(result.rows.length!==1)throw Error("revision_conflict");
     const next=record(result.rows[0]);
     await tx.execute({sql:"INSERT INTO "+AUDIT+"(kind,slug,actor_subject,revision,before_data,after_data) VALUES(?,?,?,?,?,?)",
      args:[v.kind,v.slug,subject,next.revision,old?JSON.stringify(old):null,JSON.stringify(next)]});
     await tx.commit();return next;
    }catch(error){
     if(!tx.closed)await tx.rollback().catch(()=>{});
     throw error;
    }finally{tx.close();}
   });
  },
  publicProjection:()=>withClient(async c=>{
   const result=await c.execute("SELECT kind,slug,mode,CASE WHEN mode='custom' THEN seo_title ELSE '' END AS title,CASE WHEN mode='custom' THEN meta_description ELSE '' END AS description,CASE WHEN mode='custom' AND kind='product' THEN og_image_path ELSE NULL END AS image FROM "+TABLE+" ORDER BY kind,slug LIMIT 10001");
   if(result.rows.length>10000)throw Error("seo_unavailable");
   return result.rows.map(publicRow);
  })
 });
}
