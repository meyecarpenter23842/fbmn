// Public Worker has no database token. It forwards only the exact approved
// read-model keys to the Admin Worker's named, fixed-query service binding.
import {createReadModel,PUBLIC_READ_QUERIES} from "./read-model.mjs";
const keys=new Map(Object.entries(PUBLIC_READ_QUERIES).map(([name,sql])=>[sql,name]));
export function createTursoReadModel(gateway,{enableP5=false}={}){
 if(typeof gateway?.queryRows!=="function")throw Error("public_read_unavailable");
 return createReadModel(async (sql,args=[])=>{
  const name=keys.get(sql);
  if(!name)throw Error("unapproved_public_query");
  const result=await gateway.queryRows(name,args);
  if(!Array.isArray(result))throw Error("public_read_unavailable");
  return result;
 },{enableP5});
}
