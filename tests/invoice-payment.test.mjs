import test from "node:test";
import assert from "node:assert/strict";
import { invoiceCustomerId, invoicePayment } from "../lib/invoicePayment.js";
import { financialSummary } from "../lib/financialSummary.js";
import { createCustomerId } from "../lib/browserIds.js";

test("recorded amounts override stale status and terms down to the last paise", () => {
  const row = { total: 100.01, status: "Paid", billMetadata: { terms: "old" } };
  assert.equal(invoicePayment({ ...row, paidAmount: 0 }).terms, "Due on Receipt");
  assert.equal(invoicePayment({ ...row, paymentDetails: { amountPaid: "100" } }).terms, "Balance Due");
  assert.equal(invoicePayment({ ...row, status: "Pending", paidAmount: 100.01 }).terms, "Paid in Full");
  assert.equal(invoicePayment(row).terms, "Paid in Full");
  const summary = financialSummary([{ ...row, method: "Cash", paidAmount: 100 }]);
  assert.deepEqual([summary.collected, summary.outstanding, summary.pending.length], [100, 0.01, 1]);
});

test("customer references survive repeated invoices and legacy snapshot shapes", () => {
  const id = createCustomerId();
  assert.notEqual(id, createCustomerId());
  assert.equal(invoiceCustomerId({ customerId: id, customerSnapshot: { id: "old" } }), id);
  assert.equal(invoiceCustomerId({ customerSnapshot: { id: 123 } }), "123");
  assert.equal(invoiceCustomerId({}), "");
});
