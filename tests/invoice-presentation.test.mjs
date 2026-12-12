import assert from "node:assert/strict";
import test from "node:test";
import { isTaxableHistory, savedInvoiceLineAmounts } from "../lib/billingItems.js";

test("saved invoice rows use their saved amount and preserve decimal units and discounts", () => {
  const item = { qty: 2.75, price: 10, discount: 1, amount: 26.49 };
  assert.deepEqual(savedInvoiceLineAmounts(item, false), {
    gross: 27.5, discount: 1, amount: 26.49, tax: 0, total: 26.49,
  });
  assert.equal(savedInvoiceLineAmounts({ ...item, amount: 0 }, false).total, 0);
  assert.equal(savedInvoiceLineAmounts({ ...item, amount: "" }, false).total, 26.5);
});

test("historical rows prefer recorded tax and totals and still support GST percentages", () => {
  const item = { qty: 2.5, price: 100, discount: 5, amount: 245, cgst: 22, sgst: 22, total: 289.01 };
  assert.equal(isTaxableHistory({ items: [item] }), true);
  assert.equal(savedInvoiceLineAmounts(item, true).tax, 44);
  assert.equal(savedInvoiceLineAmounts(item, true).total, 289.01);
  assert.equal(savedInvoiceLineAmounts({ ...item, taxAmount: 0 }, true).tax, 0);
  assert.equal(savedInvoiceLineAmounts({ qty: 1, price: 100, gst: 18 }, true).total, 118);
});

test("historical custom service snapshots retain recorded rounding and zero-rated lines", () => {
  const custom = Object.freeze({ name: "One-off labour", qty: 1, unit: "service",
    price: 875, discount: 0, amount: 875, total: 875 });
  assert.equal(savedInvoiceLineAmounts(custom, false).total, 875);
  assert.equal(savedInvoiceLineAmounts({ ...custom, price: 0, amount: 0, total: 0 }, false).total, 0);
  assert.equal(isTaxableHistory({ items: [custom] }), false);
});
