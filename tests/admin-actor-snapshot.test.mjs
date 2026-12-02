import test from "node:test";
import assert from "node:assert/strict";
import {loadActorSnapshot} from "../backend/admin-api/actor-snapshot.mjs";
test("actor lookup uses one parameterized statement and sees fresh grants on every call",async()=>{
 const calls=[];
 let rows=[{role:"viewer",enabled:true,channels:["public_web"],permissions:["admin.catalogue.read"]}];
 const client={async query(sql,params){calls.push({sql,params});return {rows};}};
 assert.deepEqual(await loadActorSnapshot(client,"fixture"),rows[0]);
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].params,["fixture"]);
 assert.match(calls[0].sql,/WHERE p\.auth_subject=\$1/);
 assert.match(calls[0].sql,/ORDER BY pc\.channel_code/);
 assert.match(calls[0].sql,/ORDER BY pp\.permission_key/);
 rows=[{role:"viewer",enabled:false,channels:[],permissions:[]}];
 assert.deepEqual(await loadActorSnapshot(client,"fixture"),rows[0]);
 rows=[];assert.equal(await loadActorSnapshot(client,"fixture"),null);
 assert.equal(calls.length,3);
});
test("actor lookup rejects malformed grants and propagates DB outage",async()=>{
 const client={async query(){return {rows:[{role:"owner",enabled:true,channels:null,permissions:[]}]};}};
 await assert.rejects(()=>loadActorSnapshot(client,"fixture"),/Invalid actor grants/);
 await assert.rejects(()=>loadActorSnapshot({async query(){throw Error("offline");}},"fixture"),/offline/);
});
