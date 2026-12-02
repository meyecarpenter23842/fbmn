// Shared DB-target gate. Real production Worker configs explicitly pin
// neondb until the reviewed cutover. Isolated rehearsal wrappers already
// verify the exact DB and session identity and intentionally omit this setting.
export function configuredDatabase(value){
 return value===undefined||value==="neondb"||value==="fbmn_live";
}
export async function assertDatabaseIdentity(client,expectedRole,expectedDb){
 if(!configuredDatabase(expectedDb))throw Error("Unsafe database configuration");
 const sql=expectedDb===undefined?"SELECT current_user AS role_name":
  "SELECT current_user AS role_name,current_database() AS database_name,session_user AS login_name";
 const result=await client.query(sql),row=result.rows?.[0];
 if(result.rows?.length!==1||row?.role_name!==expectedRole||
    (expectedDb!==undefined&&(row.database_name!==expectedDb||row.login_name!==expectedRole)))
  throw Error("Unsafe database identity");
}
