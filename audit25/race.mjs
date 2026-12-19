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
      const mocks={"@/lib/billingRequestStorage":"export const isRequestPhotoId=()=>true,deleteBillingRequestPhoto=async()=>({result:++globalThis.calls===1?'failed':'ok'})","next/server":"export const NextResponse=Response","@/lib/firebaseAdminBilling":"export const getBillingDb=()=>globalThis.fixtureDb","@/lib/billingServerAuth":"export const getBillingAdminContext=async()=>({role:'superadmin',id:'fixture'})","@/lib/adminAudit":"export const writeAdminAuditLog=async()=>{}"};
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
globalThis.fixtureDb=db;
const {POST}=await import("../app/api/billing/state/route.js");
const customer=async op=>POST({json:async()=>({section:"customers",operations:[op]})});
for(const key of ["c2","c3"])console.log("same phone", (await customer({type:"create",id:key,value:{id:key,name:"Fixture",phone:"9000000000"}})).status);
console.log("delete", (await customer({type:"delete",id:"c1"})).status);
console.log("linked customer retained",(await db.doc("camCrewCustomers/c1").get()).exists);
console.log("stale edit",(await customer({type:"set",id:"c1",value:{id:"c1",name:"stale",email:"bad",phone:"abc"}})).status,(await db.doc("camCrewCustomers/c1").get()).data());
await write({id,type:"set",value:{...invoice,status:"Paid",method:""}});
console.log("paid without method",(await db.doc("camCrewInvoices/"+id).get()).get("status"));
await write({id,type:"delete"});
assert.equal(await stock(),610);
console.log("restore OK");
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
const {adminAuditEntry}=await import("../lib/adminAudit.js");
console.log("system logged as",adminAuditEntry({role:"system"},{action:"service.deleted"}).actorRole);
const {GET}=await import("../app/api/cron/service-request-recovery/route.js");
process.env.CRON_SECRET="x".repeat(40);
for(const token of ["","Bearer "+process.env.CRON_SECRET])console.log("worker", (await GET({headers:new Headers({authorization:token})})).status);
}finally{await db.terminate()}



