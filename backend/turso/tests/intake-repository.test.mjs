import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createClient} from "@libsql/client";
import {createPublicIntakeRepository} from "../intake-repository.mjs";
import {publicIntakeMode,tursoPublicIntake} from "../../admin-api/turso-intake.mjs";

const env={TURSO_DATABASE_URL:"libsql://fbmn-production-test.turso.io",TURSO_AUTH_TOKEN:"synthetic"};
const DDL=await readFile(new URL("../migrations/008-contact-chatbot.sql",import.meta.url),"utf8");
async function fixture(t){
 const db=createClient({url:"file::memory:",intMode:"bigint"});
 t.after(()=>db.close());
 await db.executeMultiple(DDL);
 const repo=createPublicIntakeRepository(env,()=>({
  transaction:mode=>db.transaction(mode),close(){}
 }));
 return {db,repo};
}
function contact(overrides={}){
 return {name:"Đại lý giấy",company:"Công ty",email:"DAILY@EXAMPLE.TEST",phone:"+84 909 123 456",province:"79",
  customerGroup:"Đại lý",interests:["Tập vở học sinh"],message:"Cần mua tập",consent:true,website:"",
  startedAt:Date.now()-6000,...overrides};
}
function outsource(overrides={}){
 return {name:"Nhà sách",email:"PUBLISHER@EXAMPLE.TEST",phone:"",productType:"Tập vở",
  specifications:"",quantity:"500",desiredDate:"",details:"Cần gia công tập vở theo mẫu",
  consent:true,website:"",startedAt:Date.now()-6000,...overrides};
}
test("Neon-equivalent contact write normalizes identity and locks 10-minute email/phone cooldown",async t=>{
 const {db,repo}=await fixture(t);
 assert.equal(await repo.submitContact(contact()),true);
 const stored=(await db.execute("SELECT name,email,phone,consent_at,interests FROM fbmn_catalog_private__contact_requests")).rows[0];
 assert.equal(stored.email,"daily@example.test");
 assert.equal(stored.phone,"84909123456");
 assert.equal(stored.name,"Đại lý giấy");
 assert.deepEqual(JSON.parse(stored.interests),["Tập vở học sinh"]);
 assert.match(stored.consent_at,/^\d{4}-\d{2}-\d{2}T/);
 await assert.rejects(repo.submitContact(contact({email:"another@example.test"})),e=>e.code==="P0001");
 await assert.rejects(repo.submitContact(contact({phone:"",email:"daily@example.test"})),e=>e.code==="P0001");
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__contact_requests")).rows[0].n,1n);
 await db.execute("UPDATE fbmn_catalog_private__contact_requests SET created_at=(strftime('%Y-%m-%dT%H:%M:%f','now','-11 minutes') || '000Z')");
 assert.equal(await repo.submitContact(contact()),true);
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__contact_requests")).rows[0].n,2n);
});
test("Outsourcing identity cooldown and GDPR consent stay private",async t=>{
 const {db,repo}=await fixture(t);
 assert.equal(await repo.submitOutsourcing(outsource()),true);
 assert.equal((await db.execute("SELECT email FROM fbmn_catalog_private__outsourcing_requests")).rows[0].email,"publisher@example.test");
 await assert.rejects(repo.submitOutsourcing(outsource({email:"publisher@example.test"})),e=>e.code==="P0001");
 assert.equal(await repo.submitOutsourcing(outsource({email:"other@example.test"})),true);
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__outsourcing_requests")).rows[0].n,2n);
});
test("Gateway revalidates consent, antispam and unknown fields before any database writes",async t=>{
 const {db,repo}=await fixture(t);
 for(const bad of [
  contact({consent:false}),contact({website:"bot"}),contact({interests:["Tập vở học sinh","Tập vở học sinh"]}),
  contact({province:"XX"}),contact({startedAt:Date.now()})
 ])await assert.rejects(repo.submitContact(bad),e=>e.code==="22023");
 for(const bad of [outsource({consent:false}),outsource({website:"bot"}),
  outsource({details:"short"}),outsource({startedAt:Date.now()})])
  await assert.rejects(repo.submitOutsourcing(bad),e=>e.code==="22023");
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__contact_requests")).rows[0].n,0n);
 assert.equal((await db.execute("SELECT count(*) n FROM fbmn_catalog_private__outsourcing_requests")).rows[0].n,0n);
});
test("Turso intake is opt-in, unknown modes fail closed, and no token is required on public Worker",async()=>{
 assert.equal(publicIntakeMode({}),"neon");
 assert.throws(()=>publicIntakeMode({FBMN_PUBLIC_INTAKE_DB:"unknown"}),/intake_unavailable/);
 await assert.rejects(tursoPublicIntake({}),/intake_unavailable/);
 await assert.rejects(tursoPublicIntake({FBMN_PUBLIC_INTAKE_DB:"turso"},()=>{}),/intake_unavailable/);
 await assert.rejects(tursoPublicIntake({FBMN_PUBLIC_INTAKE_DB:"turso",
  FBMN_ADMIN_CONTACT_INBOX_DB:"turso"},()=>{}),/intake_unavailable/);
 await assert.rejects(tursoPublicIntake({FBMN_PUBLIC_INTAKE_DB:"turso",
  FBMN_ADMIN_CONTACT_INBOX_DB:"turso",FBMN_ADMIN_OUTSOURCING_INBOX_DB:"turso"},()=>{}),/missing_turso_configuration/);
});
