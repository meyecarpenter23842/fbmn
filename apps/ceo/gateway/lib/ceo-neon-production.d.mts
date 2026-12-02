import type {PoolClient,PoolConfig} from "pg";
export function parseCeoNeonConnection(raw?:string):PoolConfig|null;
export function ceoNeonConfigured(env?:Record<string,string|undefined>):boolean;
export function withVerifiedCeoNeonClient<T>(options:{
 env?:Record<string,string|undefined>,
 acquireClient:(config:PoolConfig)=>Promise<PoolClient>,
 run:(client:PoolClient)=>Promise<T>
}):Promise<T>;
