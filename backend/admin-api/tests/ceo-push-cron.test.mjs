import {test} from "node:test";
import assert from "node:assert/strict";
import {deliverScheduledPush} from "../ceo-push-cron.mjs";

test("scheduled push skips dispatch until both secret and exact production database are configured",async()=>{
 let calls=0;
 const send=async()=>{calls++;throw Error("unexpected");};
 assert.equal(await deliverScheduledPush({},send),false);
 assert.equal(await deliverScheduledPush({FBMN_CEO_PUSH_DISPATCH_SECRET:"short",EXPECTED_DB_NAME:"neondb"},send),false);
 for(const database of [undefined,null,"","maintenance","fbmn_rehearsal","other"]){
  assert.equal(await deliverScheduledPush({FBMN_CEO_PUSH_DISPATCH_SECRET:"x".repeat(40),EXPECTED_DB_NAME:database},send),false);
 }
 assert.equal(calls,0);
});
test("cron uses only the pinned CEO HTTPS endpoint, target-aware POST and existing bearer secret",async()=>{
 const secret="x".repeat(40);
 for(const database of ["neondb","fbmn_live"]){
  const sent=[];
  assert.equal(await deliverScheduledPush({FBMN_CEO_PUSH_DISPATCH_SECRET:secret,EXPECTED_DB_NAME:database},
   async(url,opts)=>{
    sent.push({url,auth:opts.headers.Authorization,database:opts.headers["X-FBMN-Database-Name"],method:opts.method,redirect:opts.redirect});
    return {ok:true,status:200};
   }),true);
  assert.deepEqual(sent,[{url:"https://ceo.fbmn.vn/api/ceo/push/dispatch",
   auth:"Bearer "+secret,database,method:"POST",redirect:"manual"}]);
 }
});
test("cron HTTP failures including old GET-only gateway surface without leaking secret",async()=>{
 const secret="s".repeat(40);
 for(const status of [405,503]){
  await assert.rejects(()=>deliverScheduledPush({FBMN_CEO_PUSH_DISPATCH_SECRET:secret,EXPECTED_DB_NAME:"neondb"},
   async()=>({ok:false,status})),/unavailable/);
 }
});
test("Cloudflare Cron never follows a dispatcher redirect",async()=>{
 await assert.rejects(()=>deliverScheduledPush(
  {FBMN_CEO_PUSH_DISPATCH_SECRET:"a".repeat(40),EXPECTED_DB_NAME:"neondb"},
  async(_url,options)=>{
   assert.equal(options.redirect,"manual");
   return {ok:false,status:302};
  }),/unavailable/);
});
