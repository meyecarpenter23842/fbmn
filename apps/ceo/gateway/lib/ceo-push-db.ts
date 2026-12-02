import "server-only";
import {Pool} from "pg";
import {ceoNeonConfigured,withVerifiedCeoNeonClient} from "./ceo-neon-production.mjs";
import type {QueryResultRow} from "pg";
import {ceoDbMode,createRehearsalCeoDb,createLiveCeoDb} from "./ceo-db-transport.mjs";

export interface CeoDbClient {
 query<R extends QueryResultRow=QueryResultRow>(sql:string,values?:unknown[]):Promise<{rows:R[];rowCount:number|null}>;
}
let pool:Pool|null=null;
let poolSource:string|undefined;
export function pushDbConfigured():boolean{
 const mode=ceoDbMode();
 if(mode==="hyperdrive-rehearsal"||mode==="hyperdrive-vps")return true;
 if(mode!=="neon")return false;
 return ceoNeonConfigured();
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
 return withVerifiedCeoNeonClient({
  async acquireClient(config){
   // Environment config is immutable for this deployment. If it somehow
   // changes in-process, refuse the existing pool rather than reuse it.
   const source=process.env.FBMN_CEO_PUSH_DATABASE_URL;
   if(pool&&poolSource!==source)throw Error("ceo_db_unavailable");
   if(!pool){
    pool=new Pool({...config,max:2,connectionTimeoutMillis:4500,
     idleTimeoutMillis:2000,statement_timeout:15000});
    poolSource=source;
   }
   return pool.connect();
  },
  run
 });
}
