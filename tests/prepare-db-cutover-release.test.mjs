import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assertPendingStage,makeBindings,assertStagedBindings,assertOldTraffic,workerVersionRequest} from "../scripts/prepare-db-cutover-release.mjs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const sha="a".repeat(40),env={GITHUB_REPOSITORY:"meyecarpenter23842/fbmn",GITHUB_RUN_ATTEMPT:"1",FBMN_RELEASE_SHA:sha,DEPLOY_TARGET:"production"};
const admin="futurebook-mien-nam-admin-api-staging";
test("first stage requires pending state and fresh exact production main",()=>{
 assertPendingStage({phase:"pending"},env,sha);
 for(const bad of [{phase:"verified"},{phase:""}])assert.throws(()=>assertPendingStage(bad,env,sha),/pending/);
 for(const patch of [{GITHUB_REPOSITORY:"alibaba240185/fbmn"},{GITHUB_RUN_ATTEMPT:"2"},{DEPLOY_TARGET:"preview"},{FBMN_RELEASE_SHA:"b".repeat(40)}])
  assert.throws(()=>assertPendingStage({phase:"pending"},{...env,...patch},sha),/BLOCKED/);
});
test("only reviewed binding configs and three required secret names are inherited",()=>{
 const cfg=JSON.parse(read("backend/admin-api/wrangler.jsonc").split("\n").filter(x=>!x.trimStart().startsWith("//")).join("\n"));
 const b=makeBindings(cfg);
 assert.deepEqual(b.filter(x=>x.type==="inherit").map(x=>x.name),["CHATBOT_CREDENTIAL_KEY","FBMN_CEO_PUSH_DISPATCH_SECRET","FBMN_CEO_DB_OPS_TOKEN"]);
 assert.equal(b.filter(x=>x.type==="hyperdrive").length,2);
 assert.ok(b.filter(x=>x.type==="inherit").every(x=>x.version_id==="a2725bd9-b80b-4b48-a2e4-31317f6c5118"));
 const req=workerVersionRequest(cfg,"worker-entry.js",Buffer.from("export default {}"),sha);
 assert.equal(req.path,"/workers/workers/"+admin+"/versions?deploy=false");
 assert.deepEqual(req.body.bindings,b);
 assert.equal(req.body.modules[0].content_base64,Buffer.from("export default {}").toString("base64"));
 assert.throws(()=>assertStagedBindings(b.map(x=>x.type==="inherit"?{...x,version_id:"latest"}:x),b.map(x=>x.type==="inherit"?{name:x.name,type:"secret_text"}:x)),/inheritance/);
 assert.doesNotMatch(JSON.stringify(b),/TURSO_|secret_text/);
 const a=b.map(x=>x.type==="inherit"?{name:x.name,type:"secret_text"}:x);
 assertStagedBindings(b,a);
 assert.throws(()=>assertStagedBindings(b,a.slice(1)),/count/);
 assert.throws(()=>assertStagedBindings(b,a.map(x=>x.name==="CEO_HYPERDRIVE"?{...x,id:"wrong"}:x)),/differs/);
 assert.throws(()=>assertStagedBindings(b,a.map(x=>x.name==="FBMN_CEO_DB_OPS_TOKEN"?{...x,type:"plain_text"}:x)),/inheritance/);
});
test("stage fails closed if old traffic or protection changes",()=>{
 const deployment=version_id=>({deployments:[{versions:[{version_id,percentage:100}]}]});
 const d={id:"dpl_G8k6gEc3okuBHKrWiURJzNb25eVP",projectId:"prj_aR7k1l9K9CRhIE7Ao1yAaIKnL26B",readyState:"READY",target:"production"};
 const state={admin:deployment("a97a08c4-6cac-4437-bd04-f1c3a62ac50a"),publicWorker:deployment("e9192f16-cec2-4dc4-b926-4638543015b6"),
  ceoAliases:[d,d],preview:[{enabled:true,previews_enabled:false},{enabled:true,previews_enabled:false}],cron:[{schedules:[{cron:"*/5 * * * *"}]},{schedules:[]}],protection:"all_except_custom_domains"};
 assertOldTraffic(state);
 for(const patch of [{admin:deployment("bad")},{ceoAliases:[d,{...d,id:"dpl_other"}]},{protection:"preview"},{cron:[{schedules:[]},{schedules:[]}]},{preview:[{enabled:true,previews_enabled:true}]}])
  assert.throws(()=>assertOldTraffic({...state,...patch}),/BLOCKED/);
});
test("coordinated stage command cannot publish or bypass normal release gates",()=>{
 const w=read(".github/workflows/db-cutover-stage.yml"),s=read("scripts/prepare-db-cutover-release.mjs");
 assert.match(w,/github.event.comment.body == '\/stage db cutover'/);
 assert.match(w,/group: fbmn-coordinated-db-production-release/);
 assert.match(w,/authorize-ceo-issue-deploy\.mjs/);
 assert.match(w,/vercel deploy --prebuilt --prod --skip-domain --yes/);
 assert.doesNotMatch(w,/vercel promote|wrangler deploy --config|wrangler versions deploy/);
 assert.match(s,/\/workers\/workers\//);
 assert.match(s,/\/versions\?deploy=false/);
 assert.doesNotMatch(s,/bindings_inherit=strict|new FormData/);
 assert.match(s,/await verifyLiveStageCommand\(env\);/);
 const upload=w.slice(w.indexOf("      - name: Stage protected CEO deployment"));
 assert.match(upload,/STAGE_COMMENT_ID:/);
 assert.match(upload,/STAGE_COMMENT_CREATED_AT:/);
 assert.match(upload,/STAGE_COMMENT_UPDATED_AT:/);
 assert.match(upload,/node scripts\/prepare-db-cutover-release\.mjs --preflight\n          url=/);
 assert.doesNotMatch(s,/\/deployments[^"\n]*",body|\/schedules[^"\n]*",body/);
 const ordinary=read(".github/workflows/dl12d-ceo-deploy.yml");
 assert.doesNotMatch(ordinary,/\/stage db cutover/);
 assert.match(ordinary,/assert-db-release-alignment\.mjs --phase-only/);
});
