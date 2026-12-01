import test from "node:test";
import assert from "node:assert/strict";
import {handleContactRequests} from "../../admin-api/contact-requests-service.mjs";
import {handleOutsourcingRequests} from "../../admin-api/outsourcing-requests-service.mjs";

const uuid="12345678-1234-4123-8123-123456789abc";
const cases=[
 {kind:"contact",path:"/v1/admin/website/contact-requests",handler:handleContactRequests},
 {kind:"outsourcing",path:"/v1/admin/website/outsourcing-requests",handler:handleOutsourcingRequests}
];
for(const {kind,path,handler} of cases){
 test(kind+" Admin GET and POST route to the same selected Turso store, never Neon",async()=>{
  const calls=[],actor={role:"owner",subject:"owner-subject"};
  const repository=async()=>({[kind]:{
   async list(page,subject){
    calls.push(["list",page,subject]);
    return {requests:[{id:uuid}],page,hasMore:false};
   },
   async change(body,subject){
    calls.push(["change",body.operation,subject]);
    if(body.expectedStatus==="handled")return {error:"revision_conflict"};
    return body.operation==="delete"?{deleted:true}:{id:body.id,status:body.status};
   }
  }});
  const db=()=>{throw Error("Neon must not be called in Turso mode");};
  const base="https://admin.futurebook.test"+path;
  const get=await handler({request:new Request(base+"?page=2"),actor,repository,db});
  assert.equal(get.status,200);
  assert.deepEqual(await get.json(),{data:{requests:[{id:uuid}],page:2,hasMore:false}});
  const post=body=>handler({request:new Request(base,{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify(body)}),actor,repository,db});
  const mark=await post({id:uuid,operation:"set_status",expectedStatus:"new",status:"handled"});
  assert.equal(mark.status,200);
  assert.deepEqual(await mark.json(),{data:{id:uuid,status:"handled"}});
  const deletion=await post({id:uuid,operation:"delete",expectedStatus:"new"});
  assert.equal(deletion.status,200);
  assert.deepEqual(await deletion.json(),{data:{deleted:true}});
  const conflict=await post({id:uuid,operation:"set_status",expectedStatus:"handled",status:"new"});
  assert.equal(conflict.status,409);
  assert.deepEqual(await conflict.json(),{error:{code:"revision_conflict"}});
  assert.deepEqual(calls,[
   ["list",2,actor.subject],["change","set_status",actor.subject],
   ["change","delete",actor.subject],["change","set_status",actor.subject]
  ]);
 });
 test(kind+" invalid request/permissions rejected before accessing Turso",async()=>{
  let hits=0;
  const repository=async()=>{hits++;throw Error("repository touched");};
  const base="https://admin.futurebook.test"+path;
  const actor={role:"viewer",subject:"viewer",permissions:["admin.website.read"]};
  const forbidden=await handler({request:new Request(base,{
   method:"POST",headers:{"content-type":"application/json"},body:"{}"}),actor,repository});
  assert.equal(forbidden.status,403);
  const invalid=await handler({request:new Request(base+"?page=0"),actor,repository});
  assert.equal(invalid.status,400);
  assert.equal(hits,0);
 });
}
