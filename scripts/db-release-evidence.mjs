/** Durable, metadata-only receipts for the serialized reviewed release jobs.
 * An unexpected active deployment is still rejected; no automatic adoption.
 */
export const REPO="meyecarpenter23842/fbmn";
const TASK="fbmn-db-alignment-v1";
const bot=u=>u?.login==="github-actions[bot]"&&u.id===41898282&&u.type==="Bot";
const hash=v=>typeof v==="string"&&/^[a-f0-9]{40}$/.test(v);
const numeric=v=>typeof v==="string"&&/^[1-9][0-9]{0,15}$/.test(v);
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const deployId=v=>typeof v==="string"&&/^dpl_[A-Za-z0-9]+$/.test(v);
const need=(ok,message)=>{if(!ok)throw Error("FBMN DB RELEASE BLOCKED: "+message);};
const step="Record reviewed DB release evidence";
const components=Object.freeze({
 "admin-worker":{key:"adminVersion",workflow:["ops-deploy-comment.yml","admin-worker-staging-comment-deploy.yml"],job:"Deploy only restricted Admin Worker STAGING",publish:"Deploy only the existing staging worker and preserve its configured bindings"},
 "public-worker":{key:"publicVersion",workflow:["ops-deploy-comment.yml","public-worker-staging-comment-deploy.yml"],job:"Deploy existing Public Worker STAGING without replacing bindings",publish:"Deploy only the existing public Worker with verified live vars"},
 "ceo":{key:"ceoDeployment",workflow:["dl12d-ceo-deploy.yml"],job:"Deploy only fbmn-ceo",publish:"Deploy only CEO project to approved target"}
});
export const releaseComponents=Object.freeze(Object.keys(components));
const config=component=>{need(Object.hasOwn(components,component),"unsupported evidence component");return components[component];};
const environment=component=>"fbmn-db-alignment-"+component;
const logUrl=runId=>"https://github.com/"+REPO+"/actions/runs/"+runId;
const idValid=(component,id)=>component==="ceo"?deployId(id):uuid(id);
function validPath(c,path){return typeof path==="string"&&c.workflow.some(p=>path===".github/workflows/"+p||path===".github/workflows/"+p+"@refs/heads/main");}
function readPayload(d,component){
 need(d&&Number.isSafeInteger(d.id)&&d.id>0&&bot(d.creator)&&d.task===TASK&&d.environment===environment(component)&&d.production_environment===true&&d.transient_environment===false,"untrusted release evidence record");
 let p=d.payload;
 if(typeof p==="string"){try{p=JSON.parse(p);}catch{p=null;}}
 need(p&&typeof p==="object"&&!Array.isArray(p)&&Object.keys(p).sort().join(",")==="component,providerId,runId,sha,version"&&p.version===1&&p.component===component&&hash(p.sha)&&p.sha===d.sha&&numeric(p.runId)&&idValid(component,p.providerId),"invalid release evidence payload");
 return p;
}
function statusValid(s,p,component){return s?.state==="success"&&bot(s.creator)&&s.environment===environment(component)&&s.log_url===logUrl(p.runId);}
function within(value,start,end){
 const v=Date.parse(value),a=Date.parse(start),b=Date.parse(end);
 return Number.isFinite(v)&&Number.isFinite(a)&&Number.isFinite(b)&&a<=v&&v<=b;
}
async function proveRun(read,p,c,d,s){
 const run=await read("/actions/runs/"+p.runId);
 need(String(run.id)===p.runId&&run.run_attempt===1&&run.event==="issue_comment"&&run.head_branch==="main"&&run.head_sha===p.sha&&run.repository?.full_name===REPO&&run.head_repository?.full_name===REPO&&validPath(c,run.path)&&run.status==="completed"&&run.conclusion==="success","release evidence run is not a successful first-attempt main release");
 const jobs=await read("/actions/runs/"+p.runId+"/attempts/1/jobs?per_page=100");
 need(Array.isArray(jobs.jobs)&&jobs.total_count===jobs.jobs.length&&jobs.jobs.length<=100,"incomplete release job evidence");
 const matches=jobs.jobs.filter(j=>j.name===c.job);
 need(matches.length===1&&matches[0].conclusion==="success"&&Array.isArray(matches[0].steps),"missing successful release job");
 const stages=matches[0].steps;
 const gates=stages.filter(x=>x.name==="Assert reviewed DB cutover and current live deployment alignment");
 const pub=stages.filter(x=>x.name===c.publish),rec=stages.filter(x=>x.name===step);
 need(gates.length>=1&&pub.length===1&&rec.length===1&&gates.every(x=>x.conclusion==="success"&&x.number<pub[0].number)&&pub[0].conclusion==="success"&&rec[0].conclusion==="success"&&pub[0].number<rec[0].number,"release evidence steps missing or unsuccessful");
 need(within(d.created_at,rec[0].started_at,rec[0].completed_at)&&within(s.created_at,rec[0].started_at,rec[0].completed_at),"release evidence created outside the verified publishing job");
}
export async function latestReleaseIds(receipt,approvedSha,read){
 const result={};
 for(const component of releaseComponents){
  const c=config(component);
  const list=await read("/deployments?environment="+environment(component)+"&task="+TASK+"&per_page=1");
  need(Array.isArray(list)&&list.length<=1,"release evidence listing invalid");
  if(!list.length){result[c.key]=receipt[c.key];continue;}
  const d=list[0],p=readPayload(d,component);
  const statuses=await read("/deployments/"+d.id+"/statuses?per_page=1");
  need(Array.isArray(statuses)&&statuses.length===1&&statusValid(statuses[0],p,component),"latest release evidence is not successful");
  await proveRun(read,p,c,d,statuses[0]);
  const comparison=await read("/compare/"+p.sha+"..."+approvedSha);
  need(["ahead","identical"].includes(comparison.status)&&comparison.merge_base_commit?.sha===p.sha,"release evidence is not on approved main ancestry");
  result[c.key]=p.providerId;
 }
 return result;
}
export function assertEvidenceContext(env,component){
 const c=config(component);
 const path=env.GITHUB_WORKFLOW_REF?.replace(REPO+"/","");
 const ops=path===".github/workflows/ops-deploy-comment.yml@refs/heads/main";
 need(env.GITHUB_REPOSITORY===REPO&&env.GITHUB_EVENT_NAME==="issue_comment"&&env.GITHUB_REF==="refs/heads/main"&&env.GITHUB_RUN_ATTEMPT==="1"&&numeric(env.GITHUB_RUN_ID)&&hash(env.FBMN_RELEASE_SHA)&&env.GITHUB_SHA===env.FBMN_RELEASE_SHA&&validPath(c,path)&&env.GITHUB_JOB===(ops?component:"deploy"),"not an approved release evidence job");
}
export function parseWranglerVersion(raw){
 need(typeof raw==="string"&&raw.length<=2*1024*1024,"invalid Worker deployment output");
 const lines=raw.split(/\r?\n/).filter(l=>l.startsWith("Current Version ID:"));
 need(lines.length===1&&uuid(lines[0].slice("Current Version ID: ".length))&&lines[0].startsWith("Current Version ID: "),"exact uploaded Worker version ID missing");
 return lines[0].slice("Current Version ID: ".length);
}
export function providerReceiptKey(component){return config(component).key;}
export async function recordEvidence(component,providerId,env,request){
 assertEvidenceContext(env,component);
 need(idValid(component,providerId),"invalid published provider ID");
 const p={version:1,component,providerId,sha:env.FBMN_RELEASE_SHA,runId:env.GITHUB_RUN_ID};
 // Metadata only. CI/Codex and synchronization have already been checked
 // by the exact approved release job before the actual provider operation.
 const d=await request("/deployments","POST",{ref:p.sha,task:TASK,auto_merge:false,required_contexts:[],payload:p,environment:environment(component),description:"FBMN verified database alignment receipt",transient_environment:false,production_environment:true});
 const verified=readPayload(d,component);
 need(Object.keys(p).every(k=>p[k]===verified[k]),"release evidence creation mismatch");
 const s=await request("/deployments/"+d.id+"/statuses","POST",{state:"success",environment:environment(component),description:"Exact active provider ID verified",log_url:logUrl(p.runId),auto_inactive:false});
 need(statusValid(s,p,component),"release evidence status creation mismatch");
 return d.id;
}
