// A single statement observes the principal and its grants in the same database
// snapshot. No permission cache: every request re-reads the current DB state.
const ACTOR_SQL = `SELECT p.role::text AS role, p.enabled,
  ARRAY(SELECT pc.channel_code FROM fbmn_admin.principal_channels pc
    WHERE pc.auth_subject=p.auth_subject ORDER BY pc.channel_code) AS channels,
  ARRAY(SELECT pp.permission_key FROM fbmn_admin.principal_permissions pp
    WHERE pp.auth_subject=p.auth_subject ORDER BY pp.permission_key) AS permissions
 FROM fbmn_admin.principals p WHERE p.auth_subject=$1`;

export async function loadActorSnapshot(client,subject) {
  const result=await client.query(ACTOR_SQL,[subject]);
  if(result.rows.length!==1)return null;
  const {role,enabled,channels,permissions}=result.rows[0];
  if(!Array.isArray(channels)||!Array.isArray(permissions)||
     channels.some(x=>typeof x!=="string")||permissions.some(x=>typeof x!=="string"))
    throw Error("Invalid actor grants");
  return {role,enabled,channels,permissions};
}
