// DB05 public intake replacement. Same validation and 10-minute cooldown
// as Neon SECURITY DEFINER functions; write lock prevents concurrent bypass.
// Auth, admin grants, prices, and unrelated tables are never accessed here.
import {tursoTargetConfig} from "./target-config.mjs";
import {validateContactRequest} from "../../lib/contact/dl9-validation.ts";
import {validateOutsourcingRequest} from "../../lib/outsourcing/validation.ts";

const CONTACT="fbmn_catalog_private__contact_requests";
const OUTSOURCE="fbmn_catalog_private__outsourcing_requests";
const stmt=(sql,args=[])=>({sql,args});
const error=code=>Object.assign(new Error("intake_unavailable"),{code});
const recent="(strftime('%Y-%m-%dT%H:%M:%f','now','-10 minutes') || '000Z')";
async function query(tx,sql,args=[]){return (await tx.execute(stmt(sql,args))).rows;}
function valid(kind,value){
 const check=(kind==="contact"?validateContactRequest:validateOutsourcingRequest)(value);
 if(!check.ok)throw error("22023");
 return check.data;
}
export function createPublicIntakeRepository(env,createClient){
 const config=tursoTargetConfig(env);
 if(typeof createClient!=="function")throw error("intake_unavailable");
 async function execute(kind,payload){
  if(kind!=="contact"&&kind!=="outsourcing")throw error("22023");
  const data=valid(kind,payload);
  const email=data.email.trim().toLowerCase();
  const phone=kind==="contact"?data.phone.replace(/[^0-9]/g,""):null;
  const db=createClient(config);
  let tx;
  try{
   // libSQL write transaction takes the write lock before the cooldown read.
   tx=await db.transaction("write");
   const duplicate=kind==="contact"?
    await query(tx,"SELECT id FROM "+CONTACT+" WHERE created_at>"+recent+
     " AND ((?<>'' AND email=?) OR (?<>'' AND phone=?)) LIMIT 1",
     [email,email,phone,phone]):
    await query(tx,"SELECT id FROM "+OUTSOURCE+" WHERE created_at>"+recent+
     " AND email=? LIMIT 1",[email]);
   if(duplicate.length)throw error("P0001");
   if(kind==="contact"){
    await tx.execute(stmt("INSERT INTO "+CONTACT+
     "(name,company,email,phone,province,customer_group,interests,message) VALUES(?,?,?,?,?,?,?,?)",
     [data.name,data.company,email,phone,data.province,data.customerGroup,
      JSON.stringify(data.interests),data.message]));
   }else{
    await tx.execute(stmt("INSERT INTO "+OUTSOURCE+
     "(name,email,phone,product_type,specifications,quantity,desired_date,details) VALUES(?,?,?,?,?,?,?,?)",
     [data.name,email,data.phone,data.productType,data.specifications,data.quantity,data.desiredDate,data.details]));
   }
   await tx.commit();
   return true; // Never expose private customer data through public RPC.
  }catch(cause){
   if(tx&&!tx.closed)await tx.rollback().catch(()=>{});
   throw cause;
  }finally{try{tx?.close();}finally{db.close();}}
 }
 return Object.freeze({
  submitContact:value=>execute("contact",value),
  submitOutsourcing:value=>execute("outsourcing",value)
 });
}
