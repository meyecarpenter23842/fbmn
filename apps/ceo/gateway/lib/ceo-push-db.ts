import "server-only";
import {Pool} from "pg";
import type {QueryResultRow} from "pg";
import {ceoDbMode,createRehearsalCeoDb,createLiveCeoDb} from "./ceo-db-transport.mjs";

export interface CeoDbClient {
 query<R extends QueryResultRow=QueryResultRow>(sql:string,values?:unknown[]):Promise<{rows:R[];rowCount:number|null}>;
}
let pool:Pool|null=null;
export function pushDbConfigured():boolean{
 const mode=ceoDbMode();
 if(mode==="hyperdrive-rehearsal"||mode==="hyperdrive-vps")return true;
 if(mode!=="neon")return false;
 const url=process.env.FBMN_CEO_PUSH_DATABASE_URL||"";
 try{
  const parsed=new URL(url);
  return ["postgres:","postgresql:"].includes(parsed.protocol)&&
   parsed.hostname.endsWith(".neon.tech")&&!!parsed.username&&!!parsed.password;
 }catch{return false;}
}
export async function withPushDb<T>(run:(db:CeoDbClient)=>Promise<T>):Promise<T>{
 if(!pushDbConfigured())throw new Error("push_not_configured");
 const mode=ceoDbMode();
 if(mode==="hyperdrive-rehearsal"||mode==="hyperdrive-vps"){
  const remote=mode==="hyperdrive-vps"?createLiveCeoDb():createRehearsalCeoDb();
  return run({async query<R extends QueryResultRow=QueryResultRow>(sql:string,values?:unknown[]){
    const result=await remote.query(sql,values);
    return {rows:result.rows as R[],rowCount:result.rowCount};
  }});
 }
 if(mode!=="neon")throw Error("push_not_configured");
 if(!pool)pool=new Pool({connectionString:process.env.FBMN_CEO_PUSH_DATABASE_URL,
  max:2,connectionTimeoutMillis:4500,idleTimeoutMillis:2000,
  statement_timeout:15000,ssl:{rejectUnauthorized:true}});
 const client=await pool.connect();
 try{return await run(client);}finally{client.release();}
}
