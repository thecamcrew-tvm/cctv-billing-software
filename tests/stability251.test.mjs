import test from "node:test";
import assert from "node:assert/strict";
import { financialSummary } from "../lib/financialSummary.js";
import { BILLING_PAYMENT_METHODS } from "../lib/smartBilling.js";

test("six payment methods and unclassified receipts reconcile in paise", () => {
  const rows = [...BILLING_PAYMENT_METHODS, "", "unknown"].map((method,id) => ({id, method, status:"Paid", total:"10.01"}));
  const result = financialSummary(rows);
  assert.deepEqual(result.methods.map(row => row.count), [1,1,1,1,1,1,2]);
  assert.equal(result.collected, 80.08);
  assert.deepEqual(result.review, [6,7]);
  assert.equal(result.methods.at(-1).value, 20.02);
});

test("cancelled, draft and unclear legacy rows stay outside active totals", () => {
  const rows = ["Paid","unpaid","Pending","Cancelled","Canceled","draft","unclear"].map((status,id) => ({status,id,total:10,method:"Cheque"}));
  const { billed, collected, outstanding, review } = financialSummary(rows);
  assert.deepEqual([billed,collected,outstanding],[30,10,20]);
  assert.deepEqual(review,[3,4,6]);
  assert.equal(rows[3].method,"Cheque");
});

test("large synthetic report reconciles", () => {
  const data = Array.from({length:100000}, (_,id) => ({id,status:id%2?"Paid":"Pending",method:"Card",total:1.25}));
  assert.equal(financialSummary(data).collected,62500);
});

import { createGraphData } from "../lib/salesGraph.js";

test("sales windows reject future and cancelled rows and include the lower bound", () => {
  const now = new Date(2026, 11, 15, 12);
  for (const [range, first] of [["7 Days","2026-12-09"],["30 Days","2026-11-16"],["3 Months","2026-09-16"],["1 Year","2026-01-01"]]) {
    const rows = [first,"2026-12-16","2025-12-31","2026-12-15"].map((date,i) => ({ date, status:i===3?"Cancelled":"Paid", total:15 }));
    assert.equal(createGraphData(rows,range,now).reduce((n,p)=>n+p.sales,0),15);
  }
  const legacy = financialSummary([{paymentDetails:{status:"Paid",method:"Card"},total:55}]);
  assert.equal(legacy.methods.find(row=>row.name==="Card").value,55);
});
