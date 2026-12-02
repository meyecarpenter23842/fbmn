export function ceoDbMode(env?:Record<string,string|undefined>):"neon"|"hyperdrive-rehearsal"|"hyperdrive-vps"|null;
export function createRehearsalCeoDb(env?:Record<string,string|undefined>,fetcher?:typeof fetch):{
 query(sql:string,values?:unknown[]):Promise<{rows:Record<string,unknown>[];rowCount:number|null}>;
};

export function rehearsalCeoSessionRequest(jwt:string,env?:Record<string,string|undefined>):{url:string;timeoutMs:number;headers:Record<string,string>}|null;

export function createLiveCeoDb(env?:Record<string,string|undefined>,fetcher?:typeof fetch):{
 query(sql:string,values?:unknown[]):Promise<{rows:Record<string,unknown>[];rowCount:number|null}>;
};

export function ceoProductionDatabaseMatches(mode:ReturnType<typeof ceoDbMode>,database:unknown):boolean;
