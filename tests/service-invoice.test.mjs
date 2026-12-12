import assert from "node:assert/strict";
import test from "node:test";
import { billingStatusLabel, matchServiceCustomer, serviceDraftKey, serviceInvoiceEligible, validServiceInvoiceId } from "../lib/serviceInvoice.js";

test("service invoice eligibility rejects unstarted, cancelled, deleting, and billed requests", () => {
  for (const status of ["in_progress", "completed"]) assert.equal(serviceInvoiceEligible({ status }), true);
  for (const status of ["new", "cancelled"]) assert.equal(serviceInvoiceEligible({ status }), false);
  assert.equal(serviceInvoiceEligible({ status: "completed", deletingAt: "timestamp" }), false);
  assert.equal(serviceInvoiceEligible({ status: "completed", billingInvoiceId: "INV-1" }), false);
  assert.equal(validServiceInvoiceId("request_1"), true);
  assert.equal(validServiceInvoiceId("../request_1"), false);
  assert.notEqual(serviceDraftKey("request_1"), "request_1");
});

test("customer matching prefers an existing link and declines ambiguous numbers", () => {
  const first = { id: "C1", phone: "+91 91234 56789" };
  const second = { id: "C2", phone: "9123456789" };
  assert.equal(matchServiceCustomer({ customerId: "C2", phone: first.phone }, [first, second]), second);
  assert.equal(matchServiceCustomer({ phone: "9123456789" }, [first]), first);
  assert.equal(matchServiceCustomer({ phone: "9123456789" }, [first, second]), null);
  assert.equal(matchServiceCustomer({ phone: "" }, [{ id: "C3" }]), null);
});

test("billing display derives payment state without changing service status", () => {
  assert.equal(billingStatusLabel({ billingState: "draft", status: "completed" }), "Draft Created");
  assert.equal(billingStatusLabel({ billingState: "invoice", status: "in_progress" }), "Invoiced");
  assert.equal(billingStatusLabel({ billingState: "invoice" }, { status: "Paid" }), "Paid");
  assert.equal(billingStatusLabel({ billingState: "invoice" }, { status: "Credited" }), "Credited");
});
