import assert from "node:assert/strict";
import test from "node:test";
import { discountLimit, invoiceDiscountPaise, lineDiscountError, maxAllowedLineDiscount, productPricingError } from "../components/billingDiscountLimit.js";
import { exactBarcodeMatches, invoiceStockWarnings, invoiceWhatsAppLink, isBillingDate, searchBillingProducts, spreadInvoiceDiscount } from "../lib/smartBilling.js";

const cable = { id: "p1", name: "Cable", barcode: "001234", hsnSac: "005555", model: "Cat6", brand: "Example", unit: "m", stock: 305 };

test("fixed and percentage discounts share each item's remaining allowance", () => {
  const row = { qty: 2, unit: "nos", price: 1500, purchasePrice: 1000 };
  assert.equal(maxAllowedLineDiscount(row), 1000);
  assert.equal(lineDiscountError({ ...row, discount: 1000 }), null);
  assert.match(lineDiscountError({ ...row, discount: 1000.01 }), /maximum/);
  assert.match(lineDiscountError({ ...row, discount: -1 }), /Check/);
  assert.equal(invoiceDiscountPaise("12.50", "percent", 300000), 37500);
  assert.equal(invoiceDiscountPaise("100.01", "percent", 300000), null);
  const capacities = [discountLimit(row).maximum - 60000, 0];
  assert.deepEqual(spreadInvoiceDiscount(invoiceDiscountPaise("400", "amount", 240000), capacities), [40000, 0]);
  assert.equal(spreadInvoiceDiscount(invoiceDiscountPaise("400.01", "amount", 240000), capacities), null);
  assert.equal(spreadInvoiceDiscount(invoiceDiscountPaise("20", "percent", 240000), capacities), null);
});

test("missing cost blocks discounts for both products and services, including restricted catalogue data", () => {
  for (const isService of [true, false]) {
    const line = { qty: 1, price: 100, isService, discount: 0.01 };
    assert.match(lineDiscountError(line, { salePrice: 100, price: 100 }), /configured cost/);
    assert.equal(maxAllowedLineDiscount(line, { costRestricted: true }), 0);
    assert.equal(maxAllowedLineDiscount(line, { purchasePrice: 0 }), 100);
    assert.equal(maxAllowedLineDiscount(line, { purchasePrice: 90 }), 10);
    assert.match(productPricingError({ price: 200, salePrice: 89, purchasePrice: 90 }), /Sale price/);
  }
});

test("unit cost is rounded up only after multiplying by the full quantity", () => {
  const product = { purchasePrice: 100, inventory: { purchase: { factor: 3 }, sellingUnits: [
    { id: "single", unit: "m", factor: 1, rate: 50, active: true },
    { id: "box", unit: "box", factor: 6, rate: 250, active: true },
  ] } };
  const line = { sellingUnitId: "single", unit: "m", price: 50, qty: 1 };
  assert.equal(maxAllowedLineDiscount(line, product), 16.66);
  assert.equal(maxAllowedLineDiscount({ ...line, qty: 3 }, product), 50);
  assert.equal(maxAllowedLineDiscount({ ...line, qty: 0.5 }, product), 8.33);
  assert.equal(maxAllowedLineDiscount({ sellingUnitId: "box", price: 250, qty: 2, unit: "box" }, product), 100);
  assert.equal(productPricingError(product), null);
  product.inventory.sellingUnits[1].rate = 199.99;
  assert.match(productPricingError(product), /Sale price/);
});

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
