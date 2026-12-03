import {test} from "node:test";
import assert from "node:assert/strict";
import {existsSync,readFileSync,statSync} from "node:fs";
import {dirname} from "node:path";
import {parseVpsReport,runVpsOperation,withVpsSsh,safeVpsFailure} from "../scripts/ops-vps-run.mjs";
import {OpsVerificationApiError} from "../scripts/authorize-ops-release.mjs";
import {buildVpsDbRead} from "../scripts/ops-vps-db-read.mjs";
const fields={
 server_version:180007,ops_role_exists:0,ops_role_login:0,ops_schema_exists:0,
 ops_other_connect:0,listen_nonloopback:0,hba_invalid:0,hba_nonloopback:0,
 hba_broad_loopback:2,admin_allowed_24h:7,admin_last_allowed_epoch:1796220000,
 admin_connections:1,public_connections:2,ceo_connections:1
};
const report=(changes={})=>"FBMN_VPS_PREFLIGHT_V1\n"+Object.entries({...fields,...changes}).map(([k,v])=>k+"="+v).join("\n")+"\n";
const env={VPS_HOST:"140.238.155.28",VPS_KNOWN_HOSTS:"140.238.155.28 ssh-ed25519 AAAATEST=",VPS_SSH_KEY:"-----BEGIN OPENSSH PRIVATE KEY-----\nfixture-not-a-real-key\n-----END OPENSSH PRIVATE KEY-----"};
test("VPS report only accepts fixed numeric aggregate fields",()=>{
 assert.equal(parseVpsReport(report()).server_version,180007);
 for(const bad of [report({server_version:170000}),report({server_version:180006}),report({server_version:180008}),report({ops_role_login:1}),
  report()+"raw secret\n",report({admin_allowed_24h:"credential"}),report().replace("hba_invalid=0","ops_role_login=0")])
   assert.throws(()=>parseVpsReport(bad));
});
test("VPS allows only preflight or NOLOGIN provisioning, refuses drift before mutation",()=>{
 const calls=[];
 const before=runVpsOperation("preflight",s=>{calls.push(s);return report();});
 assert.equal(before.ops_role_exists,0);
 assert.equal(calls.length,1);
 assert.match(calls[0],/BEGIN READ ONLY/);
 assert.throws(()=>runVpsOperation("anything",()=>assert.fail("No SQL")));
 for(const change of [{server_version:180006},{server_version:180008},{ops_role_exists:1},{ops_schema_exists:1},{hba_invalid:1},{hba_nonloopback:1},{listen_nonloopback:1}]){
   let n=0;assert.throws(()=>runVpsOperation("provision",()=>{n++;return report(change);}));
   assert.equal(n,1);
 }
 const statements=[];
 const out=runVpsOperation("provision",s=>{
   statements.push(s);
   if(statements.length===1)return report();
   if(statements.length===2){assert.match(s,/CREATE ROLE fbmn_ops_live_readonly NOLOGIN/);return "";}
   if(statements.length===3)return report({ops_role_exists:1,ops_schema_exists:1,ops_other_connect:2});
   assert.match(s,/SET LOCAL ROLE fbmn_ops_live_readonly/);
   return "ops_aggregate_schemas=5\nops_aggregate_sessions=1\n";
 });
 assert.equal(statements.length,4);
 assert.equal(out.ops_role_login,0);
 assert.equal(out.ops_other_connect,2);
 assert.equal(out.ops_aggregate_schemas,5);
});
test("SSH uses pinned exact host, fixed command, noninteractive strict host checking and deletes credentials",()=>{
 let dir;
 const result=withVpsSsh(env,run=>runVpsOperation("preflight",run),(exe,args,opts)=>{
   assert.equal(exe,"/usr/bin/ssh");
   const identity=args[args.indexOf("-i")+1];dir=dirname(identity);
   assert.equal(statSync(identity).mode&0o777,0o600);
   assert.equal(readFileSync(identity,"utf8"),env.VPS_SSH_KEY+"\n");
   assert.equal(readFileSync(dir+"/known_hosts","utf8"),env.VPS_KNOWN_HOSTS+"\n");
   assert.ok(args.includes("StrictHostKeyChecking=yes"));
   assert.ok(args.includes("IdentitiesOnly=yes"));
   assert.ok(args.includes("BatchMode=yes"));
   assert.equal(args.at(-2),"ubuntu@140.238.155.28");
   assert.equal(args.at(-1),"sudo -n -u postgres /usr/bin/psql -X -qAt -v ON_ERROR_STOP=1 -d fbmn_live");
   assert.equal(opts.env.VPS_SSH_KEY,undefined);
   assert.match(opts.input,/BEGIN READ ONLY/);
   return {status:0,signal:null,stdout:report()};
 });
 assert.equal(result.server_version,180007);
 assert.equal(existsSync(dir),false);
 for(const invalid of [{...env,VPS_HOST:"127.0.0.1"},
   {...env,VPS_KNOWN_HOSTS:env.VPS_KNOWN_HOSTS+"\n* ssh-ed25519 bad"},
   {...env,VPS_KNOWN_HOSTS:"other ssh-ed25519 AAAA"},
   {...env,VPS_SSH_KEY:"invalid"}])
   assert.throws(()=>withVpsSsh(invalid,()=>assert.fail("No connection")));
 assert.throws(()=>withVpsSsh(env,run=>run("SELECT arbitrary"),()=>assert.fail("No connection")),/Unexpected SQL/);
 let failedDir;
 assert.throws(()=>withVpsSsh(env,run=>runVpsOperation("preflight",run),(exe,args)=>{
   failedDir=dirname(args[args.indexOf("-i")+1]);return {status:255,stderr:"secret",stdout:"secret"};
 }),error=>error.message.includes("SSH or fixed SQL failed")&&!error.message.includes("secret"));
 assert.equal(existsSync(failedDir),false);
});
test("VPS workflow is issue-only, dev-only, pinned checkout, shared lock, secret step only",()=>{
 const y=readFileSync(new URL("../.github/workflows/ops-vps-comment.yml",import.meta.url),"utf8");
 assert.match(y,/issue_comment:/);
 assert.match(y,/github.repository == 'meyecarpenter23842\/fbmn'/);
 assert.match(y,/github.event.issue.number == 131/);
 assert.match(y,/fbmn-coordinated-db-production-release/);
 assert.match(y,/persist-credentials: false/);
 assert.match(y,/ops-vps-run\.mjs authorize/);
 assert.match(y,/ops-vps-run\.mjs run/);
 assert.equal((y.match(/secrets\.VPS_SSH_KEY/g)||[]).length,1);
 assert.doesNotMatch(y,/workflow_dispatch:|pull_request:|\$\{\{ github\.event\.comment\.body \}\}/);
});

test("VPS logs fixed gate reasons and typed API stages, never arbitrary error text",()=>{
 assert.equal(safeVpsFailure(Error("Exact PR head Codex review not clean")),"Exact PR head Codex review not clean");
 assert.equal(safeVpsFailure(new OpsVerificationApiError("upstream-ref",404)),"GitHub API upstream-ref HTTP 404");
 assert.equal(safeVpsFailure(new OpsVerificationApiError("private-token", "secret")),"GitHub API unknown unavailable");
 assert.equal(safeVpsFailure(Error("GitHub API upstream-ref HTTP 403 secret")),"authorization, configuration or verification failed");
 assert.equal(safeVpsFailure(Error("secret")),"authorization, configuration or verification failed");
});

test("read-only VPS command can send only its exact validated SQL",()=>{
 const target="db-count:fbmn_catalog.skus";
 const rows=[{schema:"fbmn_catalog",table:"skus",row_count:"14"}];
 let calls=0;
 const result=withVpsSsh(env,run=>runVpsOperation(target,run),(exe,args,opts)=>{
   calls++;assert.equal(opts.input,buildVpsDbRead(target));assert.match(opts.input,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
   return {status:0,signal:null,stdout:JSON.stringify(rows)};
 },target);
 assert.equal(calls,1);assert.deepEqual(result,{rows});
 assert.throws(()=>withVpsSsh(env,run=>run(buildVpsDbRead("db-health")),()=>assert.fail("No SSH"),target),/Unexpected SQL/);
 assert.throws(()=>withVpsSsh(env,run=>run(buildVpsDbRead(target)),()=>assert.fail("No SSH")),/Unexpected SQL/);
});
