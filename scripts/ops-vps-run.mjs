/** Issue #131 only; no arbitrary SSH, shell, SQL, passwords, or application releases. */
import {readFileSync,writeFileSync,mkdtempSync,rmSync,appendFileSync} from "node:fs";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {authorizeOpsVps,safeOpsVerificationApiFailure} from "./authorize-ops-release.mjs";
import {parseVpsDbTarget} from "./ops-vps-db-command.mjs";
import {buildVpsDbRead,parseVpsDbRead} from "./ops-vps-db-read.mjs";

const HOST="140.238.155.28";
const SSH_COMMAND="sudo -n -u postgres /usr/bin/psql -X -qAt -v ON_ERROR_STOP=1 -d fbmn_live";
const sql=name=>readFileSync(new URL("../backend/postgresql/"+name,import.meta.url),"utf8");
const PREFLIGHT=sql("vps-ops-preflight.sql");
const PROVISION=sql("live-ops-readonly.sql");
const VERIFY=sql("vps-ops-verify.sql");
const fields=Object.freeze([
  "server_version","ops_role_exists","ops_role_login","ops_schema_exists",
  "ops_other_connect","listen_nonloopback","hba_invalid","hba_nonloopback",
  "hba_broad_loopback","admin_allowed_24h","admin_last_allowed_epoch",
  "admin_connections","public_connections","ceo_connections"
]);

export function parseVpsReport(raw){
  if(typeof raw!=="string"||raw.length>8192)throw Error("Unexpected VPS report");
  const lines=raw.trim().split(/\r?\n/);
  if(lines.shift()!=="FBMN_VPS_PREFLIGHT_V1"||lines.length!==fields.length)throw Error("Unexpected VPS report");
  const report=Object.create(null);
  fields.forEach((field,i)=>{
    const m=/^([a-z0-9_]+)=(0|[1-9][0-9]{0,15})$/.exec(lines[i]);
    if(!m||m[1]!==field||!Number.isSafeInteger(Number(m[2])))throw Error("Unexpected VPS report field");
    report[field]=Number(m[2]);
  });
  if(report.server_version!==180007||
     ["ops_role_exists","ops_role_login","ops_schema_exists"].some(k=>report[k]>1)||
     report.ops_role_login>report.ops_role_exists)throw Error("Unexpected VPS version or role state");
  return report;
}

export function sshArgs(dir){
  return ["-F","/dev/null","-T","-i",join(dir,"identity"),
    "-o","BatchMode=yes","-o","IdentitiesOnly=yes","-o","IdentityAgent=none",
    "-o","UserKnownHostsFile="+join(dir,"known_hosts"),"-o","GlobalKnownHostsFile=/dev/null",
    "-o","StrictHostKeyChecking=yes","-o","PasswordAuthentication=no",
    "-o","KbdInteractiveAuthentication=no","-o","ConnectTimeout=12",
    "-o","ServerAliveInterval=5","-o","ServerAliveCountMax=2",
    "-o","ClearAllForwardings=yes","-o","ForwardAgent=no","-o","ForwardX11=no",
    "-o","RequestTTY=no","--","ubuntu@"+HOST,SSH_COMMAND];
}
export function withVpsSsh(env,work,spawn=spawnSync,target){
  const approvedRead=parseVpsDbTarget(target)?buildVpsDbRead(target):null;
  if(env.VPS_HOST!==HOST)throw Error("Missing or unexpected VPS_HOST");
  const known=(env.VPS_KNOWN_HOSTS||"").trim();
  const hostPattern=/^140\.238\.155\.28 ssh-ed25519 [A-Za-z0-9+/]+={0,2}$/;
  if(known.length>1024||!hostPattern.test(known))throw Error("Invalid pinned VPS host key");
  const key=(env.VPS_SSH_KEY||"").replace(/\r\n/g,"\n").trim();
  const first=key.split("\n")[0];
  if(key.length>32768||!/^-----BEGIN (?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----$/.test(first)||
     !key.endsWith("\n"+first.replace("BEGIN","END")))throw Error("Invalid VPS key format");
  const dir=mkdtempSync(join(tmpdir(),"fbmn-ops-ssh-"));
  try {
    writeFileSync(join(dir,"identity"),key+"\n",{mode:0o600,flag:"wx"});
    writeFileSync(join(dir,"known_hosts"),known+"\n",{mode:0o600,flag:"wx"});
    const run=statement=>{
      if(![PREFLIGHT,PROVISION,VERIFY].includes(statement)&&
         (approvedRead===null||statement!==approvedRead))throw Error("Unexpected SQL payload");
      // A read command can never use the provisioning SQL.
      if(approvedRead!==null&&statement!==approvedRead)throw Error("Unexpected SQL payload");
      const result=spawn("/usr/bin/ssh",sshArgs(dir),{
        input:statement,encoding:"utf8",timeout:90000,maxBuffer:262144,
        env:{PATH:"/usr/bin:/bin",HOME:dir,LANG:"C",LC_ALL:"C"},
        stdio:["pipe","pipe","pipe"],
      });
      if(result.error||result.status!==0||result.signal)throw Error("SSH or fixed SQL failed; inspect stage, never print raw output");
      return result.stdout;
    };
    return work(run);
  }finally{rmSync(dir,{recursive:true,force:true});}
}
export function runVpsOperation(target,run){
  if(parseVpsDbTarget(target))return {rows:parseVpsDbRead(target,run(buildVpsDbRead(target)))};
  if(!["preflight","provision"].includes(target))throw Error("Unsupported VPS operation");
  const before=parseVpsReport(run(PREFLIGHT));
  if(target==="preflight")return before;
  if(before.ops_role_exists!==0||before.ops_schema_exists!==0)
    throw Error("OPS role/schema already present; inspect preflight, no automatic retry");
  if(before.hba_invalid!==0||before.listen_nonloopback!==0||before.hba_nonloopback!==0)
    throw Error("Unexpected VPS listener or HBA; no provisioning attempted");
  run(PROVISION); // Exact reviewed transaction; creates NOLOGIN only.
  const after=parseVpsReport(run(PREFLIGHT));
  if(after.ops_role_exists!==1||after.ops_role_login!==0||after.ops_schema_exists!==1)
    throw Error("Provision readback mismatch; inspect preflight before any retry");
  if(run(VERIFY).trim()!=="ops_aggregate_schemas=5\nops_aggregate_sessions=1")
    throw Error("NOLOGIN aggregate readback failed; inspect preflight before any retry");
  return {...after,ops_aggregate_schemas:5,ops_aggregate_sessions:1};
}

async function main(){
  const env=process.env,event=JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,"utf8"));
  const result=await authorizeOpsVps(env,event);
  if(process.argv[2]==="authorize"){
    appendFileSync(env.GITHUB_OUTPUT,Object.entries(result).map(([k,v])=>k+"="+v+"\n").join(""));
    console.log("Authorized exact reviewed VPS operation: "+result.target);
    return;
  }
  if(process.argv[2]!=="run"||env.EXPECTED_SHA!==result.sha||env.EXPECTED_TARGET!==result.target)
    throw Error("Unexpected VPS execution context");
  const report=withVpsSsh(env,run=>runVpsOperation(result.target,run),spawnSync,result.target);
  if(parseVpsDbTarget(result.target)){
    const lines=report.rows.map(row=>JSON.stringify(row)).join("\n");
    console.log("FBMN_VPS_DB_READ_PASS "+result.target+"\n"+lines);
    appendFileSync(env.GITHUB_STEP_SUMMARY,"## VPS "+result.target+" — fbmn_live, READ ONLY\n\n"+lines.split("\n").map(line=>"    "+line).join("\n")+"\n\nMetadata/aggregates only. No raw rows or credential changes. Table statistics are estimates; count command is exact for an ordinary heap.\n");
  }else{
    const lines=Object.entries(report).map(([k,v])=>k+"="+v).join("\n");
    console.log("FBMN_VPS_"+result.target.toUpperCase()+"_PASS\n"+lines);
    appendFileSync(env.GITHUB_STEP_SUMMARY,"## VPS "+result.target+" — fbmn_live, local peer postgres\n\n"+lines+"\n\nNOLOGIN provisioning only; no credential or release change. Connection counts and aggregate audit are not authenticated end-to-end Admin/CEO acceptance.\n");
  }
}
// Only exact fixed messages or typed API errors can enter logs. No raw error,
// response body, endpoint path, credential, SQL or stderr is displayed.
export function safeVpsFailure(error){
 const known=new Set([
  "Invalid OPS event","Invalid OPS requester","Invalid OPS command","Unsupported OPS command",
  "Missing OPS permission token","Unable to verify current repository permission",
  "OPS requires current write-level repository access","Comment was not an unedited creation",
  "Unable to verify live OPS comment or Issue","Control Issue closed or invalid",
  "Comment deleted, edited or not in control Issue",
  "Rerun denied; submit a fresh Issue comment","Unexpected release workflow context",
  "Not a VPS command","Release target changed","Missing GitHub read token",
  "Invalid release verification list","Release verification pagination limit",
  "Trusted main advanced; issue a new comment","Invalid main tree",
  "Main must be the latest reviewed same-repo PR merge","Reviewed PR identity mismatch",
  "Main tree differs from exact reviewed PR","Incomplete PR check results",
  "Required PR CI not green","VPS requires all exact-head checks green",
  "Latest main CI not green","Exact PR head Codex review not clean",
  "Invalid upstream main","Dev and upstream main trees differ",
  "Main advanced during authorization","Unexpected VPS execution context",
  "Missing or unexpected VPS_HOST","Invalid pinned VPS host key","Invalid VPS key format",
  "Unexpected VPS report","Unexpected VPS report field","Unexpected VPS version or role state",
  "Unsupported VPS DB read","Invalid VPS DB report","VPS table not found or empty catalog",
  "SSH or fixed SQL failed; inspect stage, never print raw output",
  "OPS role/schema already present; inspect preflight, no automatic retry",
  "Unexpected VPS listener or HBA; no provisioning attempted",
  "Provision readback mismatch; inspect preflight before any retry",
  "NOLOGIN aggregate readback failed; inspect preflight before any retry"
 ]);
 const api=safeOpsVerificationApiFailure(error);
 return api??(known.has(error?.message)?error.message:"authorization, configuration or verification failed");
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{await main();}catch(error){
   console.error("FBMN VPS failed: "+safeVpsFailure(error));
   process.exitCode=1;
 }
}
