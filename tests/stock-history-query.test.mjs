import test from "node:test";
import assert from "node:assert/strict";
import { FieldPath } from "firebase-admin/firestore";
import { stockHistoryQuery } from "../lib/stockHistoryQuery.js";

function capture(queryString) {
  const calls = [];
  const query = {
    where(...args) { calls.push(["where", ...args]); return this; },
    orderBy(...args) { calls.push(["orderBy", ...args]); return this; },
  };
  assert.equal(stockHistoryQuery(query, new URLSearchParams(queryString)), query);
  return calls;
}

test("stock history keeps deterministic descending pagination with or without equality filters", () => {
  const order = [["orderBy", "createdAt", "desc"], ["orderBy", FieldPath.documentId(), "desc"]];
  assert.deepEqual(capture(""), order);
  assert.deepEqual(capture("product=007"), [...order, ["where", "productId", "==", "007"]]);
  assert.deepEqual(capture("type=invoice_restore"), [...order, ["where", "type", "==", "invoice_restore"]]);
  assert.deepEqual(capture("product=007&type=stock_in"), [...order, ["where", "productId", "==", "007"], ["where", "type", "==", "stock_in"]]);
});

test("stock history includes the complete Kolkata business date and rejects invalid filters", () => {
  assert.deepEqual(capture("from=2026-12-12&to=2026-12-12").slice(2), [
    ["where", "createdAt", ">=", new Date("2026-12-11T18:30:00.000Z")],
    ["where", "createdAt", "<", new Date("2026-12-12T18:30:00.000Z")],
  ]);
  for (const query of ["from=2026-02-30", "from=2026-12-13&to=2026-12-12", "type=bad", "product=a%2Fb"]) {
    assert.throws(() => capture(query), error => error.status === 400);
  }
});
