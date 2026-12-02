// Production must explicitly pin its database. Only isolated rehearsal
// entrypoints opt in at construction, never via runtime deployment variables.
export function configuredDatabase(value,rehearsal=false){
 return rehearsal===true?value==="fbmn_rehearsal":value==="neondb"||value==="fbmn_live";
}
export function matchesConfiguredDatabase(caller,configured){
 return configuredDatabase(configured)&&caller===configured;
}
export async function assertDatabaseIdentity(client,expectedRole,expectedDb,rehearsal=false){
 if(!configuredDatabase(expectedDb,rehearsal))throw Error("Unsafe database configuration");
 const result=await client.query("SELECT current_user AS role_name,current_database() AS database_name,session_user AS login_name"),row=result.rows?.[0];
 if(result.rows?.length!==1||row?.role_name!==expectedRole||
    row.database_name!==expectedDb||row.login_name!==expectedRole)
  throw Error("Unsafe database identity");
}
