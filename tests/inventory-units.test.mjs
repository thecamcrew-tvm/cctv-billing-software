import assert from "node:assert/strict";
import test from "node:test";
import { baseQuantityMilli, costForSellingUnit, inventoryConfiguration, inventoryStatus, normalizedProductNumber } from "../lib/inventoryUnits.js";
import { catalogueResponse, invoiceResponse } from "../lib/inventoryVisibility.js";

const meter = { unit: "m", factor: 1, rate: 30, id: "meter", active: true };
const roll = { unit: "roll", factor: 305, rate: 8500, id: "roll", active: true };
const inventory = { purchase: roll, sellingUnits: [meter, roll], defaultId: "meter", minimumStock: 50 };

test("opening stock, metre and full roll use one canonical quantity", () => {
  assert.equal(baseQuantityMilli(10, { unit: "nos" }, "nos") - baseQuantityMilli(2, { unit: "nos" }, "nos"), 8000);
  assert.equal(baseQuantityMilli(2, roll, "m"), 610000);
  assert.equal(610000 - baseQuantityMilli(15.5, meter, "m"), 594500);
  assert.equal(594500 - baseQuantityMilli(1, roll, "m"), 289500);
  assert.equal(baseQuantityMilli(5, { unit: "box", factor: 10 }, "nos") - 7000, 43000);
  assert.equal(baseQuantityMilli(0, roll, "m", true), 0);
});

test("conversion and quantity precision reject values that would round stock", () => {
  assert.equal(baseQuantityMilli("12.125", meter, "m"), 12125);
  assert.throws(() => baseQuantityMilli(1.5, { unit: "nos" }, "nos"));
  assert.throws(() => baseQuantityMilli("0.001", { unit: "m", factor: "1.001" }, "m"));
  assert.throws(() => baseQuantityMilli(1.11, { unit: "custom", customUnit: "Length", factor: 1, precision: 1 }, "m"));
  assert.throws(() => inventoryConfiguration({ inventory: { ...inventory, defaultId: "missing" } }, "m"));
});

test("catalogue uses explicit cost factors, normalized identity and stock thresholds", () => {
  const config = inventoryConfiguration({ inventory }, "m");
  assert.equal(costForSellingUnit({ inventory: config, purchasePrice: 6100 }, meter), 20);
  assert.equal(costForSellingUnit({ inventory: config, purchasePrice: 6100 }, roll), 6100);
  assert.equal(normalizedProductNumber("  001-AbC "), "001-abc");
  assert.equal(inventoryStatus({ inventory: config, stock: 40 }), "Low stock");
  assert.equal(inventoryStatus({ inventory: config, stock: 0 }), "Out of stock");
  assert.equal(inventoryStatus({ inventory: config, stock: 20, productType: "service" }), "Not tracked");
});

test("restricted product and invoice JSON excludes purchase-cost fields", () => {
  const admin = { role: "admin" };
  const product = { price: 6100, salePrice: 8500, purchasePrice: 6100, profit: 2400, inventory };
  assert.equal(catalogueResponse(product, admin).price, 8500);
  for (const secret of ["purchasePrice", "profit"]) assert.equal(Object.hasOwn(catalogueResponse(product, admin), secret), false);
  assert.equal(catalogueResponse(product, { role: "superadmin" }).purchasePrice, 6100);
  assert.deepEqual(invoiceResponse({ items: [{ price: 30, purchasePrice: 20, conversionFactor: 1 }] }, admin).items,
    [{ price: 30, conversionFactor: 1 }]);
});
