import test from "node:test";
import assert from "node:assert/strict";
import { Timestamp } from "firebase-admin/firestore";
import { products, movements, archive, marker, planStock, stageArchive } from "../scripts/stock-history-plan.mjs";
import { stockAdjustment } from "../lib/inventoryUnits.js";

const id = "a".repeat(20);
const time = Timestamp.now();
function fixture() {
  return [
    { path: products + "/p1", data: { id:"p1", name:"Fixture", number:"F1", unit:"nos", stock:7,
      productType:"product", price:500, purchasePrice:250, inventory:{minimumStock:2},
      isActive:false, allocatedStock:0 } },
    { path: movements + "/" + id, data: { productId:"p1", reference:"p1", type:"opening",
      unit:"nos", before:0, change:7, after:7, createdAt:time } },
  ];
}

test("only explicitly selected independent openings are archived and replaced without a product write", () => {
  const records = fixture();
  const state = new Map(records.map(r => [r.path,r.data]));
  const db = {doc:path => path};
  const tx = {
    create(path,value) { assert(!state.has(path)); state.set(path,value); },
    delete(path) { assert(state.delete(path)); },
  };
  const product = records[0].data;
  const before = structuredClone(product);
  stageArchive(tx, db, records, [id], "digest", time);
  assert.deepEqual(state.get(products + "/p1"), before);
  assert.deepEqual(state.get(archive + "/" + id), records[1].data);
  assert(!state.has(movements + "/" + id));
  assert(state.has(marker));
  const baseline = state.get(movements + "/baseline-" + id);
  assert.equal(baseline.after, 7);
  assert.equal(baseline.before, 0);
  const next = stockAdjustment(product, { type:"stock_in", quantity:"3", unit:"base" });
  assert.equal(next.before, baseline.after);
  assert.equal(next.after, 10);
  assert.throws(() => planStock([...state].map(([path,data]) => ({path,data}))), /Already archived/);
});

test("linked transactions, receipts, mixed history and ambiguous approvals fail closed", () => {
  for (const field of [{invoiceId:"inv"}, {type:"invoice_sale"}, {transactionId:"receipt"}, {reason:"New Purchase"}]) {
    const rows = fixture();
    Object.assign(rows[1].data,field);
    assert.equal(planStock(rows)[0].reviewable,false);
  }
  const rows = fixture();
  rows.push({path:"camCrewInvoices/inv",data:{items:[{productId:"p1"}]}});
  assert.equal(planStock(rows)[0].reviewable,false);
  for (const ids of [[],[id,id],["unknown"]]) {
    assert.throws(() => stageArchive(null,null,fixture(),ids,"digest",time),/Invalid opening scope/);
  }
  const mixed = fixture();
  mixed.push({path:movements+"/purchase",data:{...mixed[1].data,type:"stock_in",before:7,change:1,after:8}});
  assert.throws(() => planStock(mixed),/Stock mismatch/);
  mixed[0].data.stock = 8;
  assert.equal(planStock(mixed)[0].reviewable,false);
});
