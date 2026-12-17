import assert from "node:assert/strict";
import test from "node:test";
import { baseQuantityMilli, compatibleUnits, costForSellingUnit, inventoryConfiguration, inventoryStatus, normalizedProductNumber } from "../lib/inventoryUnits.js";
import { UNITS, quantityAttributes, quantityMilli, unitSnapshot } from "../lib/billingItems.js";
import { catalogueResponse, invoiceResponse } from "../lib/inventoryVisibility.js";

test("invoice quantity inputs match minimums and steps for every supported unit", () => {
  const whole = ["nos", "pieces", "roll", "coil", "bag", "can", "box", "set", "pair", "pack", "job", "service"];
  const decimal = ["m", "ft", "cm", "sqft", "sqm", "kg", "g", "l", "ml", "hour", "day", "custom"];
  assert.deepEqual(UNITS.map(([id]) => id).sort(), [...whole, ...decimal].sort());
  for (const unit of [...whole, ...decimal]) {
    const step = whole.includes(unit) ? "1" : "0.001";
    assert.deepEqual(quantityAttributes(unit), { min: step, step }, unit);
    assert.equal(quantityMilli(step, unit), whole.includes(unit) ? 1000 : 1);
    for (const invalid of ["0", "-1", "abc", whole.includes(unit) ? "0.5" : "0.0001"]) {
      assert.throws(() => quantityMilli(invalid, unit), /Quantity/);
    }
  }
});

const meter = { unit: "m", factor: 1, rate: 30, id: "meter", active: true };
const roll = { unit: "roll", factor: 305, rate: 8500, id: "roll", active: true };
const inventory = { purchase: roll, sellingUnits: [meter, roll], defaultId: "meter", minimumStock: 50 };

test("compatible purchase and selling units use exact canonical quantities", () => {
  const families = {
    nos: ["nos", "box", "pack"], pieces: ["pieces", "box", "pack"], m: ["m", "roll", "coil"],
    ft: ["ft", "roll", "coil"], kg: ["kg", "g", "bag"], l: ["l", "ml", "can"], set: ["set"], pair: ["pair"],
  };
  for (const [base, options] of Object.entries(families)) {
    assert.deepEqual(compatibleUnits(base), options);
    for (const unit of options) {
      const factor = unit === base ? 1 : ["g", "ml"].includes(unit) ? 0.001 : 10;
      const purchase = { unit, factor };
      const sellingUnits = [{ unit: base, id: "base", factor: 1, rate: 90 }];
      if (unit !== base) sellingUnits.push({ ...purchase, id: "second", rate: 1000 });
      const config = inventoryConfiguration({ inventory: { purchase, sellingUnits, defaultId: "base" } }, base);
      assert.equal(baseQuantityMilli(2, config.purchase, base), factor * 2000);
      assert.equal(costForSellingUnit({ inventory: config, purchasePrice: 500 }, config.sellingUnits[0]), 500 / factor);
      assert.throws(() => inventoryConfiguration({ inventory: { ...config, purchase: { unit } } }, base));
    }
  }
  assert.equal(unitSnapshot({ unit: "pcs" }).unit, "nos");
  assert.throws(() => baseQuantityMilli(0.5, { unit: "pieces" }, "pieces"));
});

test("fixed conversions, packaging compatibility and custom unit identities are enforced", () => {
  for (const [base, unit, factor] of [["nos","roll",10], ["kg","g",1], ["l","ml",1000], ["m","m",2], ["pair","box",5]]) {
    assert.throws(() => inventoryConfiguration({ inventory: { purchase: { unit, factor },
      sellingUnits: [{ id: "base", unit: base, factor: 1, rate: 10 }], defaultId: "base" } }, base));
  }
  const custom = { unit: "custom", customUnit: "Sheet", precision: 0, id: "one", rate: 10, factor: 1 };
  const bundle = { ...custom, customUnit: "Bundle", id: "bundle", factor: 25, rate: 250 };
  const value = { customUnit: "Sheet", inventory: { purchase: bundle, defaultId: "one", sellingUnits: [custom, bundle] } };
  assert.equal(baseQuantityMilli(2, inventoryConfiguration(value, "custom").purchase, "custom"), 50000);
  value.inventory.sellingUnits.push({ ...bundle, id: "again", customUnit: "bundle" });
  assert.throws(() => inventoryConfiguration(value, "custom"), /only be configured once/);
});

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

test("a legacy conversion can retain its identity and change price without being silently reset", () => {
  const prior = { purchase: { unit: "roll", factor: 15 }, sellingUnits: [
    { unit: "roll", factor: 15, id: "legacy-roll", rate: 50, active: true },
  ], defaultId: "legacy-roll", minimumStock: 2 };
  const edited = { ...prior, sellingUnits: [{ ...prior.sellingUnits[0], rate: 60 }] };
  assert.throws(() => inventoryConfiguration({ inventory: edited }, "nos"), /compatible/);
  const result = inventoryConfiguration({ inventory: edited }, "nos", prior);
  assert.equal(result.defaultId, "legacy-roll");
  assert.equal(result.sellingUnits[0].rate, 60);
  assert.equal(result.sellingUnits[0].factor, 15);
  assert.throws(() => inventoryConfiguration({ inventory: { ...edited, purchase: { unit: "roll", factor: 20 } } }, "nos", prior));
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
