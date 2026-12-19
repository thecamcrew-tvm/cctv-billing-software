import { seedDemoSeries } from "../tests/demo-series.mjs";
import "node:test";
import assert from "node:assert/strict";
import * as modules from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {Firestore} from "firebase-admin/firestore";
process.env.FIRESTORE_EMULATOR_HOST="127.0.0.1:18765";
const db=new Firestore({projectId:"demo-erp25-"+Date.now()});
try {
  const hook = modules.registerHooks({
    resolve(specifier, context, next) {
      const mocks={"@/lib/billingRequestStorage":"export const isRequestPhotoId=()=>true,deleteBillingRequestPhoto=async()=>({result:++globalThis.calls===1?'failed':'ok'})","next/server":"export const NextResponse=Response","@/lib/firebaseAdminBilling":"export const getBillingDb=()=>globalThis.fixtureDb","@/lib/billingServerAuth":"export const getBillingAdminContext=async()=>globalThis.actor","@/lib/adminAudit":"export const writeAdminAuditLog=async()=>{}"};
      if(mocks[specifier])return {url:"data:text/javascript,"+encodeURIComponent(mocks[specifier]),shortCircuit:true};
      if (specifier === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true };
      if (specifier.startsWith("@/")) return next(pathToFileURL(resolve(specifier.slice(2) + ".js")).href, context);
      return next(specifier, context);
    },
  });

    const { saveBillingRecords } = await import("../lib/billingRecordWrites.js");
await db.doc("camCrewCustomers/c1").set({name:"Fixture"});
    const actor = { role: "superadmin", id: "admin" };
    const createProduct = (id, number) => ({ type: "create", id, value: {
      id, number, name: "Fixture cable", unit: "m", hsnSac: "001234", price: 30, purchasePrice: 6100, openingStock: 2, openingUnit: "purchase",
      inventory: { minimumStock: 50, purchase: { unit: "roll", factor: 305 }, defaultId: "meter",
        sellingUnits: [{ id: "meter", unit: "m", factor: 1, rate: 30 }, { id: "roll", unit: "roll", factor: 305, rate: 8500 }] },
    } });
    const createInvoice = (id, tuples) => ({ type: "create", id, value: { id, customerId: "c1", date: "2026-12-12",
      status: "Pending", method: "", items: tuples.map(([sellingUnitId, unit, qty, price]) => ({
        productId: "cable", name: "Fixture cable", hsnSac: "001234", sellingUnitId, unit, qty, price, discount: 0,
      })) } });
    const productPath = "camCrewProducts/cable";
const write=(op)=>saveBillingRecords(db,"invoices",[op],true,null,actor);
const stock=async()=> (await db.doc(productPath).get()).data().stock;
await saveBillingRecords(db,"products",[createProduct("cable","001")],true,null,actor);
assert.equal(await stock(),610);
const sale=id=>write(createInvoice(id,[["roll","roll",1,8500],["meter","m",1.125,30]]));
await seedDemoSeries(db);
const results=await Promise.allSettled([sale("A"),sale("B")]);
console.log(results.map(r=>r.reason?.message||r.status));
assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
assert.equal(await stock(),303.875);
const id=results.find(result => result.status === "fulfilled").value.saved[0].id;
const invoice=(await db.doc("camCrewInvoices/"+id).get()).data();
assert.equal(invoice.total,8533.75);
console.log("race and total OK");
globalThis.fixtureDb=db;globalThis.actor=actor;
const {POST,GET:stateGET}=await import("../app/api/billing/state/route.js");
const customer=async op=>POST({json:async()=>({section:"customers",operations:[op]})});
const del=id=>customer({type:"delete",id});
const add=(id,phone)=>customer({type:"create",id,value:{id,name:"Fixture",phone}});
assert.equal((await del("c1")).status,409);
assert.equal((await add("c2","9000000000")).status,200);
assert.equal((await add("c3","+91 9000000000")).status,409);
assert.equal((await add("c4","abc")).status,400);
assert.equal((await customer({type:"create",id:"bad",value:{id:"bad",name:"Name",email:"bad"}})).status,400);
const edit=()=>customer({type:"set",id:"c1",value:{id:"c1",name:"Edited"}});
assert.deepEqual((await Promise.all([edit(),edit()])).map(r=>r.status).sort(),[200,409]);
globalThis.actor={id:"limited",role:"admin",permissions:{customers:{view:true}}};
assert.equal((await del("c2")).status,403);
const post=body=>POST({json:async()=>body});
assert.equal((await post({section:"settings",value:{company:"Denied"}})).status,403);
assert.equal((await post({section:"invoices",operations:[{type:"set",id,value:{...invoice,status:"Paid",method:"Cash"}}]})).status,403);
globalThis.actor=actor;
assert.equal((await post({section:"settings",value:{company:"Test"}})).status,200);
assert.equal((await db.doc("camCrewConfig/businessSettings").get()).get("company"),"Test");
const revision=(await db.doc("camCrewCustomers/c2").get()).get("customerRevision");
assert.equal((await customer({type:"delete",id:"c2",expectedRevision:revision})).status,200);
assert.equal((await customer({type:"set",id:"c2",value:{id:"c2",name:"Old"}})).status,404);
console.log("customer, settings, permissions OK");
await db.doc("camCrewCustomers/7").set({name:"Historical"});
for (const [path,body] of [
  ["camCrewInvoices/old",{customerId:7}],
  ["camCrewInvoices/old",{customerSnapshot:{id:"7"}}],
  ["camCrewInvoiceDrafts/old",{draft:{customerId:"7"}}],
  ["billingClientRequests/old",{customerId:"7"}]
]) {
  await db.doc(path).set(body);
  assert.equal((await del("7")).status,409);
  await db.doc(path).delete();
}
assert.equal((await del("7")).status,200);
const conflict=await Promise.all([add("dupA","9234567890"),add("dupB","9234567890")]);
assert.deepEqual(conflict.map(r=>r.status).sort(),[200,409]);
console.log("legacy links, service, drafts and concurrent contacts OK");
for(const method of ["","Unsupported"])await assert.rejects(write({id,type:"set",value:{...invoice,status:"Paid",method}}),/payment/);
await write({id,type:"set",value:{...invoice,status:"Paid",method:"Card"}});
assert.equal(await stock(),303.875);
const paid=(await db.doc("camCrewInvoices/"+id).get()).data();
paid.items[1].qty=2;
await write({id,type:"set",value:paid});
assert.equal(await stock(),303);
await write({id,type:"delete"});
assert.equal(await stock(),610);
console.log("restore OK");
await db.doc("camCrewCustomers/race").set({name:"Race"});
const racing=createInvoice("sale-race",[["meter","m",2,30]]);
racing.value.customerId="race";
const outcomes=await Promise.allSettled([write(racing),del("race")]);
const exists=async path=>(await db.doc(path).get()).exists;
assert.equal(outcomes[0].status === "fulfilled" && await exists("camCrewInvoices/" + outcomes[0].value.saved[0].id),await exists("camCrewCustomers/race"));
console.log("delete vs create",outcomes[0].status,outcomes[1].value?.status);
const {applyServiceWorkUpdate}=await import("../lib/serviceWorkUpdates.js");
const docRef=db.doc("billingClientRequests/work");
await docRef.set({status:"new",customerId:"c1"});
const work=body=>applyServiceWorkUpdate({db,docRef,body,changedBy:{...actor,name:"Tester"},rejectChange:message=>new Error(message)});
await work({status:"in_progress",description:"Inspect",progressStage:"Work Started",equipmentCollection:{productDetails:"Recorder",expectedReturnDate:"2030-12-01"}});
const finish=()=>work({status:"completed",description:"Done"});
await assert.rejects(finish());
const equipmentId=(await docRef.collection("collectedEquipment").get()).docs[0].id;
await work({action:"return_equipment",equipmentId});
await finish();
await assert.rejects(finish());
const draft={serviceRef:docRef,actor,ref:db.doc("camCrewInvoiceDrafts/service:work"),revision:0};
const link=key=>saveBillingRecords(db,"invoices",[createInvoice(key,[["meter","m",1,30]])],true,draft,actor);
await link("service1");
await assert.rejects(link("service2"),/already has/);
await assert.rejects(write({id:"service1",type:"delete"}),/retained/);
console.log("custody and service conversion OK");
const {scheduleServiceDeletion,undoServiceDeletion,recoverServiceAssets}=await import("../lib/serviceRequestRecovery.js");
const req=db.doc("billingClientRequests/r1"),job=db.doc("billingClientRequestAssetJobs/r1");
globalThis.calls=0;
await req.set({images:[{storageProvider:"cloudinary",publicId:"demo"}]});
const first=await scheduleServiceDeletion(db,req);
console.log("undo ms",first.deadline-(await req.get()).get("deletingAt").toMillis());
await undoServiceDeletion(db,req,first.token);
assert.equal((await job.get()).exists,false);
await scheduleServiceDeletion(db,req);
await job.update({dueAt:new Date(0),undoUntil:new Date(0)});
console.log("failure",await recoverServiceAssets(db));
assert.equal((await req.get()).exists,true);
await job.update({dueAt:new Date(0)});
console.log("retry",await recoverServiceAssets(db),"repeat",await recoverServiceAssets(db));
assert.equal((await req.get()).exists,false);
assert.equal(globalThis.calls,2);
const {linePaise,invoiceLineAmounts}=await import("../lib/billingItems.js");
assert.equal(linePaise("0.005",1,0,"m").amount,1);
assert.equal(linePaise("1.25",12.34,1,"m").amount,1443);
for(const q of [0,-1,"0.0001"])assert.throws(()=>linePaise(q,5,0,"m"));
assert.equal(invoiceLineAmounts({qty:2,price:100,discount:10,gst:18},true).total,224.2);
console.log("arithmetic OK");
await db.doc("camCrewConfig/businessSettings").update({bankAccountNumber:"0000000"});
globalThis.actor={role:"admin",id:"limited",permissions:{dashboard:{view:true}}};
const response=await stateGET({});
assert.equal(response.status,200);
const {state}=await response.json();
assert.equal(state.productCount,1);
assert.equal(state.settings.bankAccountNumber,undefined);
assert.equal(state.invoices[0].items,undefined);
assert.equal(state.customerCount,(await db.collection("camCrewCustomers").get()).size);
globalThis.actor=actor;
console.log("scoped summaries OK");
for (let i=0; i<6;i++) {
  const batch=db.batch();
  for (let n=0;n<200;n++) {
    const key="sample"+(i*200+n);
    batch.create(db.collection("camCrewInvoices").doc(key),{status:"Pending",total:1,items:[{name:"demo".repeat(200)}]});
  }
  await batch.commit();
}
for (const role of ["superadmin","overview","admin"]) {
  globalThis.actor={role:role==="overview"?"superadmin":role,id:"bench",permissions:{dashboard:{view:true}}};
  const start=Date.now(), response=await stateGET(role==="overview"?{nextUrl:new URL("http://localhost/?view=overview")}:{});
  const data=await response.text();
  assert.equal(response.status,200);
  const result=JSON.parse(data).state;
  if(role==="overview"){
    assert.equal(result.customerCount,state.customerCount);
    assert.equal(result.invoices[0].items,undefined);
    assert.equal(result.products[0].stock,await stock());
  }
  const count=result.invoices.length;
  assert.ok(count>=1200);
  console.log("benchmark",role,count,Buffer.byteLength(data),"bytes",Date.now()-start,"ms");
}
const {adminAuditEntry}=await import("../lib/adminAudit.js");
assert.equal(adminAuditEntry({role:"system"},{action:"service.deleted"}).actorRole,"system");
const {GET}=await import("../app/api/cron/service-request-recovery/route.js");
process.env.CRON_SECRET="x".repeat(40);
for(const token of ["","Bearer "+process.env.CRON_SECRET])console.log("worker", (await GET({headers:new Headers({authorization:token})})).status);
}finally{await db.terminate()}



