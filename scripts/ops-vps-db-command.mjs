/** Pure fixed diagnostic command grammar. Never accepts SQL or shell text. */
export const BUSINESS_SCHEMAS=Object.freeze(["fbmn_admin","fbmn_catalog","fbmn_catalog_private","fbmn_public","futurebook"]);
const fixed=new Set(["health","schema","counts","activity","session","tables","fingerprint","ceo-acl","ceo-alerts"]);
const identifier=/^[a-z_][a-z0-9_]{0,62}$/;
export function isCatalogIdentifier(value){
  return typeof value==="string"&&identifier.test(value)&&!value.includes("\n")&&!value.includes("\r");
}
export function parseVpsDbTarget(target){
  if(typeof target!=="string"||target.length>160)return null;
  const parts=target.split(":");
  if(parts.length===1&&parts[0].startsWith("db-")&&fixed.has(parts[0].slice(3)))
    return {check:parts[0].slice(3)};
  if(parts.length!==2||!["db-describe","db-count"].includes(parts[0]))return null;
  const object=parts[1].split(".");
  if(object.length!==2||!BUSINESS_SCHEMAS.includes(object[0])||!isCatalogIdentifier(object[1]))return null;
  return {check:parts[0].slice(3),schema:object[0],table:object[1]};
}
export function parseVpsDbCommand(command){
  if(typeof command!=="string"||!command.startsWith("/vps db ")||command.length>170)return null;
  const args=command.slice(8).split(" ");
  const target="db-"+args.join(":");
  const parsed=parseVpsDbTarget(target);
  if(!parsed||args.length!==(parsed.table?2:1))return null;
  return target;
}
