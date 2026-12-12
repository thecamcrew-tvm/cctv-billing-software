import assert from "node:assert/strict";
import test from "node:test";
import { exactBarcodeMatches, invoiceStockWarnings, invoiceWhatsAppLink, isBillingDate, searchBillingProducts, spreadInvoiceDiscount } from "../lib/smartBilling.js";

const cable = { id: "p1", name: "Cable", barcode: "001234", hsnSac: "005555", model: "Cat6", brand: "Example", unit: "m", stock: 305 };

test("searches extended catalogue metadata and preserves leading zeros in barcode matching", () => {
  assert.deepEqual(searchBillingProducts([cable], "Cat6 005555"), [cable]);
  assert.deepEqual(exactBarcodeMatches([cable], "1234"), []);
  assert.equal(exactBarcodeMatches([cable, { ...cable, id: "p2" }], "001234").length, 2);
});

test("combined decimal quantities warn only after exceeding live catalogue stock", () => {
  const line = { productId: cable.id, unit: "m", qty: 75.5 };
  assert.equal(invoiceStockWarnings([line, { ...line, qty: 229.5 }], [cable]).size, 0);
  assert.match(invoiceStockWarnings([line, { ...line, qty: 229.501 }], [cable]).get(cable.id), /305.001/);
  assert.match(invoiceStockWarnings([{ ...line, unit: "ft" }], [cable]).get(cable.id), /unit/);
});

test("distributes overall discounts exactly without exceeding a line's remaining capacity", () => {
  assert.deepEqual(spreadInvoiceDiscount(5, [3, 3, 3]), [2, 2, 1]);
  assert.deepEqual(spreadInvoiceDiscount(4, [0, 2, 2]), [0, 2, 2]);
  assert.equal(spreadInvoiceDiscount(6, [2, 3]), null);
});

test("validates calendar dates and shares a manually opened WhatsApp message", () => {
  assert.equal(isBillingDate("2026-02-29"), false);
  assert.equal(isBillingDate("2028-02-29"), true);
  const invoice = { id: "INV-2026-025", customerName: "A & B", customerSnapshot: { customerPhone: "9876543210" }, total: 250, status: "Pending" };
  const link = new URL(invoiceWhatsAppLink(invoice, String));
  assert.equal(link.pathname, "/919876543210");
  assert.match(link.searchParams.get("text"), /A & B[\s\S]+Balance Due: 250/);
  assert.equal(invoiceWhatsAppLink({ ...invoice, customerSnapshot: {} }, String), null);
});
